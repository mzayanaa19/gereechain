# GereeChain ◆ — үе шаттай фриланс гэрээ блокчэйн дээр

**GereeChain** нь захиалагч ба фрилансерын хоорондох гэрээг Ethereum ухаалаг гэрээгээр баталгаажуулдаг
вэб апп. Мөнгө контрактад түгжигдэж, ажил үе шат бүрээр хүлээлгэн өгөгдөхөд төлөгдөнө.

| Онцлог | Тайлбар |
|---|---|
| **Үе шаттай төлбөр** | Нэг ажлыг 1–5 үе шатад хуваана. Үе шат бүрийг тусад нь зөвшөөрч төлнө. |
| **Арбитр** | Ажил үүсгэхдээ гуравдагч этгээд (арбитр) сонгоно. Маргаан гарвал арбитр үлдсэн мөнгийг хувиар хуваана (жишээ нь 70% / 30%). |
| **Хугацаа хамгаалалт** | Захиалагч 7 хоногийн дотор хариу өгөхгүй бол фрилансер мөнгөө өөрөө авна. Фрилансер эцсийн хугацаанаас хоцорвол захиалагч үлдэгдлээ буцаан авна. |
| **Үнэлгээ** | Ажил хаагдсаны дараа хоёр тал бие биенээ 1–5 одоор үнэлнэ. Профайл дээр дундаж үнэлгээ харагдана. |
| **Аюулгүй төлбөр** | "Pull payment" загвар: мөнгө эхлээд үлдэгдэлд бичигдэж, хэрэглэгч өөрөө татаж авна. Reentrancy хамгаалалттай. |
| **Хоёр хэл** | Монгол / English, нэг товчоор солигдоно. |

## Ажлын урсгал

```
Захиалагч: createJob (ETH түгжинэ)            ──► Open
Фрилансер: takeJob                             ──► Active
  ├─ Фрилансер: submitMilestone(link)
  │    ├─ Захиалагч: approveMilestone          ──► төлөгдөнө, дараагийн үе шат
  │    └─ 7 хоног чимээгүй: claimAfterReview   ──► фрилансер өөрөө авна
  ├─ Хугацаа хэтэрсэн: refundAfterDeadline     ──► Closed (захиалагчид буцаана)
  └─ Аль нэг тал: openDispute                  ──► Disputed
         └─ Арбитр: resolveDispute(%)           ──► Closed
Нээлттэй үед захиалагч: cancelJob              ──► Cancelled
Closed үед: rate(1–5), дурын үед: withdraw()
```

## Бүтэц

| Зам | Агуулга |
|---|---|
| `contracts/GereeChain.sol` | Ухаалаг гэрээ (Solidity 0.8.24) |
| `test/GereeChain.test.js` | 16 автомат тест |
| `frontend/index.html`, `app.js`, `style.css`, `i18n.js` | Вэб апп (HTML + CSS + JavaScript, build алхамгүй) |
| `frontend/deploy.html` | MetaMask-аар контрактыг Sepolia-д байршуулах хуудас |
| `frontend/config.js` | Контрактын хаяг, сүлжээний тохиргоо |
| `frontend/abi.js` | ABI + bytecode (`npm run export` үүсгэнэ) |
| `.github/workflows/pages.yml` | Тест ажиллуулаад `frontend/`-ийг GitHub Pages-д нийтэлнэ |

## Командууд

```bash
npm install
npm test          # тест ажиллуулах
npm run export    # compile хийж frontend/abi.js-ийг шинэчлэх
```

Solidity compiler-ийг npm-ийн `solc` багцаас авдаг тул интернэтээс татах шаардлагагүй.

## Sepolia-д байршуулах

1. Sepolia тест ETH аваарай (жишээ нь Google Cloud Web3 faucet, Alchemy faucet).
2. `frontend/deploy.html`-ийг нээж (локал эсвэл GitHub Pages дээр), MetaMask холбоод **Deploy** дарна.
3. Гарсан хаягийг `frontend/config.js` доторх `contractAddress`-д хийж commit/push хийнэ.
   Түр туршихдаа `index.html?c=0xХАЯГ` гэж нээж болно.

## Локал дээр ажиллуулах

```bash
npx hardhat node                                     # 1-р терминал
npx hardhat run scripts/deploy.js --network localhost  # 2-р терминал
```

`frontend/config.js` дотор `chainId: "0x7a69"`, `rpcUrls: ["http://127.0.0.1:8545"]` болгоод,
`frontend/` хавтсыг жижиг сервероор (`npx serve frontend` эсвэл `python3 -m http.server -d frontend`) нээнэ.
MetaMask-д Hardhat-ийн тест данснуудын аль нэгийг импорт хийж туршина.

---

*Сургалтын зорилготой төсөл. Аудит хийгдээгүй тул зөвхөн тестнет дээр ашиглана уу. Хувийн түлхүүр, нууц мэдээлэл repo-д хадгалагдахгүй.*

**English summary:** GereeChain is a milestone-based freelance escrow with an arbiter for disputes,
a 7-day auto-release review window, deadline refunds, on-chain two-way ratings and a bilingual
(Mongolian/English) plain HTML/CSS/JS frontend.
