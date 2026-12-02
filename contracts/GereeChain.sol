// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title GereeChain — milestone escrow with an arbiter, deadlines and reputation
/// @notice A client funds a job split into 1-5 milestones. A freelancer delivers
///         them one by one. Each milestone is paid on approval, or automatically
///         after a review period if the client stays silent. Either side can open
///         a dispute, which the arbiter chosen at creation settles by percentage.
///         Payouts use the pull pattern: balances are credited, then withdrawn.
contract GereeChain {
    // ------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------

    enum JobState { Open, Active, Disputed, Closed, Cancelled }
    enum MilestoneState { Pending, Submitted, Paid, Refunded }

    struct Milestone {
        string title;
        uint256 amount;
        string proof;        // link to delivered work
        uint64 submittedAt;  // 0 until submitted
        MilestoneState state;
    }

    struct Job {
        address client;
        address freelancer;
        address arbiter;
        uint64 createdAt;
        uint64 deadline;     // freelancer must submit the current milestone before this
        JobState state;
        uint8 current;       // index of the milestone being worked on
        uint256 remaining;   // ETH still locked for this job
        string title;
    }

    // ------------------------------------------------------------------
    // Constants & storage
    // ------------------------------------------------------------------

    uint8 public constant MAX_MILESTONES = 5;
    uint64 public constant REVIEW_PERIOD = 7 days;

    uint256 public jobCount;
    mapping(uint256 => Job) private _jobs;
    mapping(uint256 => Milestone[]) private _milestones;

    mapping(address => uint256) public balances;      // withdrawable ETH
    mapping(address => uint256) public totalEarned;   // lifetime freelancer income
    mapping(address => uint256) public ratingSum;
    mapping(address => uint256) public ratingCount;
    mapping(uint256 => mapping(address => bool)) public hasRated;

    bool private _locked;

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    event JobCreated(uint256 indexed id, address indexed client, address indexed arbiter, uint256 total);
    event JobTaken(uint256 indexed id, address indexed freelancer);
    event JobCancelled(uint256 indexed id);
    event MilestoneSubmitted(uint256 indexed id, uint8 index, string proof);
    event MilestonePaid(uint256 indexed id, uint8 index, uint256 amount, bool auto_);
    event Refunded(uint256 indexed id, uint256 amount);
    event DisputeOpened(uint256 indexed id, address indexed by);
    event DisputeResolved(uint256 indexed id, uint8 freelancerPercent, uint256 toFreelancer, uint256 toClient);
    event Rated(uint256 indexed id, address indexed from, address indexed to, uint8 score);
    event Withdrawn(address indexed account, uint256 amount);

    // ------------------------------------------------------------------
    // Errors
    // ------------------------------------------------------------------

    error NotFound();
    error NotAllowed();
    error BadState();
    error BadInput();
    error TooEarly();
    error Expired();
    error TransferFailed();
    error Reentrancy();

    // ------------------------------------------------------------------
    // Modifiers
    // ------------------------------------------------------------------

    modifier exists(uint256 id) {
        if (id == 0 || id > jobCount) revert NotFound();
        _;
    }

    modifier inState(uint256 id, JobState s) {
        if (_jobs[id].state != s) revert BadState();
        _;
    }

    modifier nonReentrant() {
        if (_locked) revert Reentrancy();
        _locked = true;
        _;
        _locked = false;
    }

    // ------------------------------------------------------------------
    // Client actions
    // ------------------------------------------------------------------

    /// @param title     short job description
    /// @param arbiter   neutral third party who settles disputes
    /// @param deadline  unix time by which each milestone must be submitted
    /// @param titles    milestone titles
    /// @param amounts   milestone amounts in wei; must sum to msg.value
    function createJob(
        string calldata title,
        address arbiter,
        uint64 deadline,
        string[] calldata titles,
        uint256[] calldata amounts
    ) external payable returns (uint256 id) {
        uint256 n = titles.length;
        if (bytes(title).length == 0) revert BadInput();
        if (n == 0 || n > MAX_MILESTONES || n != amounts.length) revert BadInput();
        if (arbiter == address(0) || arbiter == msg.sender) revert BadInput();
        if (deadline <= block.timestamp) revert BadInput();

        uint256 sum;
        for (uint256 i; i < n; ++i) {
            if (amounts[i] == 0) revert BadInput();
            sum += amounts[i];
        }
        if (sum != msg.value) revert BadInput();

        id = ++jobCount;
        Job storage j = _jobs[id];
        j.client = msg.sender;
        j.arbiter = arbiter;
        j.createdAt = uint64(block.timestamp);
        j.deadline = deadline;
        j.state = JobState.Open;
        j.remaining = sum;
        j.title = title;

        for (uint256 i; i < n; ++i) {
            _milestones[id].push(Milestone(titles[i], amounts[i], "", 0, MilestoneState.Pending));
        }
        emit JobCreated(id, msg.sender, arbiter, sum);
    }

    /// Cancel a job nobody has taken yet. All ETH returns to the client.
    function cancelJob(uint256 id) external exists(id) inState(id, JobState.Open) {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotAllowed();
        j.state = JobState.Cancelled;
        _refundRest(id, j.current);
        emit JobCancelled(id);
    }

    /// Approve the current milestone and pay the freelancer for it.
    function approveMilestone(uint256 id) external exists(id) inState(id, JobState.Active) {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotAllowed();
        if (_milestones[id][j.current].state != MilestoneState.Submitted) revert BadState();
        _payCurrent(id, false);
    }

    /// If the deadline passed and the current milestone was never submitted,
    /// the client takes back everything that is still locked.
    function refundAfterDeadline(uint256 id) external exists(id) inState(id, JobState.Active) {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotAllowed();
        if (block.timestamp <= j.deadline) revert TooEarly();
        if (_milestones[id][j.current].state != MilestoneState.Pending) revert BadState();
        j.state = JobState.Closed;
        _refundRest(id, j.current);
    }

    // ------------------------------------------------------------------
    // Freelancer actions
    // ------------------------------------------------------------------

    function takeJob(uint256 id) external exists(id) inState(id, JobState.Open) {
        Job storage j = _jobs[id];
        if (msg.sender == j.client || msg.sender == j.arbiter) revert NotAllowed();
        if (block.timestamp > j.deadline) revert Expired();
        j.freelancer = msg.sender;
        j.state = JobState.Active;
        emit JobTaken(id, msg.sender);
    }

    function submitMilestone(uint256 id, string calldata proof)
        external exists(id) inState(id, JobState.Active)
    {
        Job storage j = _jobs[id];
        if (msg.sender != j.freelancer) revert NotAllowed();
        if (bytes(proof).length == 0) revert BadInput();
        Milestone storage m = _milestones[id][j.current];
        if (m.state != MilestoneState.Pending) revert BadState();
        if (block.timestamp > j.deadline) revert Expired();
        m.proof = proof;
        m.submittedAt = uint64(block.timestamp);
        m.state = MilestoneState.Submitted;
        emit MilestoneSubmitted(id, j.current, proof);
    }

    /// The client did not react within REVIEW_PERIOD: the freelancer pays themselves.
    function claimAfterReview(uint256 id) external exists(id) inState(id, JobState.Active) {
        Job storage j = _jobs[id];
        if (msg.sender != j.freelancer) revert NotAllowed();
        Milestone storage m = _milestones[id][j.current];
        if (m.state != MilestoneState.Submitted) revert BadState();
        if (block.timestamp < m.submittedAt + REVIEW_PERIOD) revert TooEarly();
        _payCurrent(id, true);
    }

    // ------------------------------------------------------------------
    // Disputes
    // ------------------------------------------------------------------

    function openDispute(uint256 id) external exists(id) inState(id, JobState.Active) {
        Job storage j = _jobs[id];
        if (msg.sender != j.client && msg.sender != j.freelancer) revert NotAllowed();
        j.state = JobState.Disputed;
        emit DisputeOpened(id, msg.sender);
    }

    /// The arbiter splits all ETH still locked in the job.
    /// @param freelancerPercent 0-100; the rest goes back to the client
    function resolveDispute(uint256 id, uint8 freelancerPercent)
        external exists(id) inState(id, JobState.Disputed)
    {
        Job storage j = _jobs[id];
        if (msg.sender != j.arbiter) revert NotAllowed();
        if (freelancerPercent > 100) revert BadInput();

        uint256 total = j.remaining;
        uint256 toFreelancer = (total * freelancerPercent) / 100;
        uint256 toClient = total - toFreelancer;

        j.remaining = 0;
        j.state = JobState.Closed;
        Milestone[] storage ms = _milestones[id];
        for (uint256 i = j.current; i < ms.length; ++i) {
            ms[i].state = MilestoneState.Refunded;
        }

        if (toFreelancer > 0) {
            balances[j.freelancer] += toFreelancer;
            totalEarned[j.freelancer] += toFreelancer;
        }
        if (toClient > 0) balances[j.client] += toClient;
        emit DisputeResolved(id, freelancerPercent, toFreelancer, toClient);
    }

    // ------------------------------------------------------------------
    // Reputation
    // ------------------------------------------------------------------

    /// After a job is closed, client and freelancer may rate each other once (1-5).
    function rate(uint256 id, uint8 score) external exists(id) inState(id, JobState.Closed) {
        if (score < 1 || score > 5) revert BadInput();
        Job storage j = _jobs[id];
        address target;
        if (msg.sender == j.client) target = j.freelancer;
        else if (msg.sender == j.freelancer) target = j.client;
        else revert NotAllowed();
        if (hasRated[id][msg.sender]) revert BadState();
        hasRated[id][msg.sender] = true;
        ratingSum[target] += score;
        ratingCount[target] += 1;
        emit Rated(id, msg.sender, target, score);
    }

    // ------------------------------------------------------------------
    // Withdraw
    // ------------------------------------------------------------------

    function withdraw() external nonReentrant {
        uint256 amount = balances[msg.sender];
        if (amount == 0) revert BadState();
        balances[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function getJob(uint256 id) external view exists(id) returns (Job memory) {
        return _jobs[id];
    }

    function getMilestones(uint256 id) external view exists(id) returns (Milestone[] memory) {
        return _milestones[id];
    }

    /// @return avgTimes100 average rating multiplied by 100 (e.g. 467 = 4.67)
    function reputation(address who) external view returns (uint256 avgTimes100, uint256 count) {
        count = ratingCount[who];
        avgTimes100 = count == 0 ? 0 : (ratingSum[who] * 100) / count;
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _payCurrent(uint256 id, bool auto_) private {
        Job storage j = _jobs[id];
        uint8 idx = j.current;
        Milestone storage m = _milestones[id][idx];
        uint256 amount = m.amount;

        m.state = MilestoneState.Paid;
        j.remaining -= amount;
        balances[j.freelancer] += amount;
        totalEarned[j.freelancer] += amount;

        if (idx + 1 == _milestones[id].length) {
            j.state = JobState.Closed;
        } else {
            j.current = idx + 1;
        }
        emit MilestonePaid(id, idx, amount, auto_);
    }

    function _refundRest(uint256 id, uint8 from) private {
        Job storage j = _jobs[id];
        Milestone[] storage ms = _milestones[id];
        for (uint256 i = from; i < ms.length; ++i) {
            ms[i].state = MilestoneState.Refunded;
        }
        uint256 amount = j.remaining;
        j.remaining = 0;
        balances[j.client] += amount;
        emit Refunded(id, amount);
    }
}
