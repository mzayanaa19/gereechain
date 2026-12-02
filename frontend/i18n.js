// Language handling (Mongolian / English).
// Static text lives in index.html as <span lang="mn"> / <span lang="en"> pairs and
// style.css hides the inactive language. Only placeholders and runtime messages are here.
const TEXT = {
  mn: {
    jobTitlePh: "ж.нь: Кафены лого ба вэб сайт",
    msTitlePh: "Үе шатын нэр",
    proofPh: "Ажлын холбоос (https://…)",
    percentPh: "Фрилансерт %",
    searchPh: "Ажил хайх…",
    noMetamask: "MetaMask олдсонгүй. Хөтөч дээрээ MetaMask суулгана уу.",
    connectFirst: "Үйлдэл хийхийн тулд MetaMask хэтэвчээ холбоно уу.",
    sending: "Гүйлгээ илгээж байна… MetaMask-аа шалгана уу.",
    done: "Амжилттай!",
    error: "Алдаа",
    rejected: "гүйлгээг цуцалсан",
    wrongNet: "Буруу сүлжээ. Зөв сүлжээ рүү шилжүүлж байна…",
    you: "та",
    days: "өдөр",
    hours: "цаг",
    expired: "хугацаа дууссан",
  },
  en: {
    jobTitlePh: "e.g. Café logo and website",
    msTitlePh: "Milestone title",
    proofPh: "Link to work (https://…)",
    percentPh: "% to freelancer",
    searchPh: "Search jobs…",
    noMetamask: "MetaMask not found. Please install it in your browser.",
    connectFirst: "Connect your MetaMask wallet to take actions.",
    sending: "Sending transaction… check MetaMask.",
    done: "Done!",
    error: "Error",
    rejected: "transaction rejected",
    wrongNet: "Wrong network. Switching…",
    you: "you",
    days: "d",
    hours: "h",
    expired: "expired",
  },
};

let LANG = localStorage.getItem("geree.lang") || "mn";

/** Look up a runtime message in the active language. */
const t = (key) => TEXT[LANG][key] ?? TEXT.en[key] ?? key;

/** Set <html lang> (CSS uses it to show the right spans) and fill placeholders. */
function applyI18n(root = document) {
  document.documentElement.lang = LANG;
  root.querySelectorAll("[data-i18n-ph]").forEach((n) => (n.placeholder = t(n.dataset.i18nPh)));
}

/** Switch between Mongolian and English and remember the choice. */
function toggleLang() {
  LANG = LANG === "mn" ? "en" : "mn";
  localStorage.setItem("geree.lang", LANG);
  applyI18n();
}
