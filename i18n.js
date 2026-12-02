// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Niklas Herlyn
/* Feed Multilingual Engine (DE / EN / ES / FR / FA / ZH / RU) — zero dependencies, safe RTL for Persian,
 * auto-detects ?lang=de|en|es|fr|fa|zh|ru or browser locale. */
(function () {
  "use strict";

  const STORAGE_KEY = "feed_lang_v1";
  const SUPPORTED_LANGS = ["de", "en", "es", "fr", "fa", "zh", "ru"];
  const LANG_META = {
    de: { code: "de", short: "DE", label: "Deutsch", dir: "ltr", toast: "Sprache: Deutsch" },
    en: { code: "en", short: "EN", label: "English", dir: "ltr", toast: "Language: English" },
    es: { code: "es", short: "ES", label: "Español", dir: "ltr", toast: "Idioma: Español" },
    fr: { code: "fr", short: "FR", label: "Français", dir: "ltr", toast: "Langue : Français" },
    fa: { code: "fa", short: "FA", label: "فارسی", dir: "rtl", toast: "زبان: فارسی" },
    zh: { code: "zh", short: "中文", label: "中文", dir: "ltr", toast: "语言：中文" },
    ru: { code: "ru", short: "RU", label: "Русский", dir: "ltr", toast: "Язык: Русский" },
  };

  function normalizeLang(raw) {
    const s = String(raw || "").trim().toLowerCase().split("-")[0];
    return SUPPORTED_LANGS.includes(s) ? s : "";
  }

  function detectInitialLang() {
    try {
      const qs = new URLSearchParams(location.search || "");
      const q = normalizeLang(qs.get("lang"));
      if (q) {
        localStorage.setItem(STORAGE_KEY, q);
        return q;
      }
      const saved = normalizeLang(localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch {}
    const nav = normalizeLang(navigator.language || navigator.userLanguage || "de");
    return nav || "en";
  }

  let currentLang = detectInitialLang();
  const isEn = () => currentLang !== "de";
  const isRtl = () => currentLang === "fa";

  // Idiomatic dynamic UI phrase translations keyed by English source string
  const PHRASES = {
    fa: {
      "My Desk": "میز من",
      "Archive": "بایگانی",
      "Collection": "مجموعه",
      "Circle": "حلقه دوستان",
      "Portfolio": "نمایه",
      "My Portfolio ↗": "نمایه من ↗",
      "Your Portfolio": "نمایه شما",
      "Public view": "نمای عمومی",
      "Sheet": "برگه",
      "+ Sheet": "+ برگه",
      "Bays": "بخش‌ها",
      "Sources": "منابع",
      "Recipe": "دستور فید",
      "Paper": "کاغذ",
      "Format": "قالب",
      "Search": "جستجو",
      "Activity": "فعالیت‌ها",
      "Imprint": "مشخصات و حریم خصوصی",
      "Save": "ذخیره",
      "Cancel": "لغو",
      "Close": "بستن",
      "Delete": "حذف",
      "Local-only": "فقط محلی",
      "Local active": "سرور محلی فعال",
      "NETWORK & YOUR KEY": "شبکه و کلید شما",
      "FRIENDS & GROUPS": "دوستان و گروه‌ها",
      "DIRECT & OFFLINE (WI-FI / QR)": "همگام‌سازی مستقیم و آفلاین (وای‌فای / QR)",
      "RECEIVER DEGREE (MAX 3 DEGREES)": "درجه دریافت (حداکثر ۳ درجه)",
      "CARD-BACK & PORTFOLIO": "پشت کارت و نمایه",
      "Share profile link": "کپی لینک نمایه",
      "Display name…": "نام نمایشی…",
      "Profile link (#u=…) or ID…": "لینک نمایه (#u=…) یا شناسه…",
      "Request": "درخواست",
      "Follow": "دنبال کردن",
      "Add friend": "درخواست دوستی",
      "Accept request ↔": "پذیرش درخواست ↔",
      "Request sent ✓": "درخواست ارسال شد ✓",
      "Friends ↔ ✓": "دوستان متقابل ↔ ✓",
      "Friends ↔": "دوستان ↔",
      "Courier (Sync)": "پیک (همگام‌سازی)",
      "One-Time": "یک‌بار همگام‌سازی",
      "SYNC CONTACTS (BLIND)": "مخاطبین همگام‌سازی (کور)",
      "Courier": "پیک",
      "Add Friend ↔": "افزودن به دوستان ↔",
      "Offline App ✓": "اپلیکیشن آفلاین ✓",
      "Scan QR (Camera)": "اسکن QR (دوربین)",
      "Stop Scanner": "توقف اسکنر",
      "↔ Mutual": "↔ دوستی متقابل",
      "1st deg": "درجه ۱",
      "2nd deg": "درجه ۲",
      "3rd deg": "درجه ۳",
      "Save Layout": "ذخیره چیدمان",
      "Card-Back": "پشت کارت",
      "Open in Portfolio ↗": "باز کردن در نمایه ↗",
      "Keep as Bay": "نگهداری در نوار",
      "Pinned ✓": "سنجاق شد ✓",
      "Link (#u=…)": "لینک (#u=…)",
      "Requests": "درخواست‌ها",
      "All": "همه",
      "Mutual ↔": "دوستان ↔",
      "Friends": "دوستان",
      "Acquaintances": "آشنایان",
      "Topics": "موضوعات",
      "World": "جهان",
      "Grid-Lock": "قفل شبکه",
      "Free grid": "شبکه آزاد",
      "open": "باز",
      "locked": "قفل‌شده",
      "Direct · Local": "مستقیم · محلی",
      "Direct · Wi-Fi": "مستقیم · وای‌فای",
      "Offline view": "نمای آفلاین",
      "Offline Pairing (QR / Code)": "اتصال آفلاین بدون اینترنت (QR / کد)",
      "1. Invite (Create QR)": "۱. دعوت (ساخت QR)",
      "2. Paste Answer → Connect": "۲. کد پاسخ را بزنید ← اتصال",
      "Paste Invite → Create Answer": "کد دعوت را بزنید ← ساخت پاسخ",
      "Copy Code": "کپی کد",
      "Connect": "اتصال",
      "Offline Bundle ↓": "بسته آفلاین ↓",
      "Offline Bundle ↑": "ورود بسته ↑",
      "Ready · auto-links mutual friends on Wi-Fi": "آماده · اتصال خودکار دوستان در وای‌فای محلی",
      "Key on 1st post": "کلید با اولین پست",
      "→ Local to Bay": "→ ذخیره در بخش محلی",
      "↗ Share to Portfolio": "↗ اشتراک در نمایه",
      "E2E ✓": "رمزگذاری سرتاسری ✓",
      "E2E 🔒": "رمزگذاری‌شده 🔒",
      "Language": "زبان",
      "Desk & Filter": "میز و فیلتر",
      "Start": "شروع",
      "Feed · Guide": "Feed · راهنما",
      "Your Empty Desk — Build Your Own Feed": "میز خالی شما — فید خود را بسازید",
      "Three calm spaces: \"My Desk\" is your live feed (RSS, open web & tiles) · \"Archive\" privately holds only your own sheets & picks (0% feed noise) · \"Circle\" is your shared portfolio for friends.": "سه فضای آرام: «میز من» فید زنده شماست (RSS، وب باز و کارت‌ها) · «بایگانی» فقط برگه‌ها و یادداشت‌های شخصی شماست · «حلقه دوستان» نمایه مشترک شما با رمزگذاری سرتاسری و همگام‌سازی محلی است.",
      "Welcome to Feed": "به Feed خوش آمدید",
    },
    zh: {
      "My Desk": "我的桌面",
      "Archive": "归档",
      "Collection": "收藏",
      "Circle": "圈子",
      "Portfolio": "个人主页",
      "My Portfolio ↗": "我的主页 ↗",
      "Your Portfolio": "你的主页",
      "Public view": "公开视图",
      "Sheet": "文档页",
      "+ Sheet": "+ 新文档",
      "Bays": "分区",
      "Sources": "信息源",
      "Recipe": "排序配方",
      "Paper": "纸张",
      "Format": "格式",
      "Search": "搜索",
      "Activity": "动态",
      "Imprint": "法律与隐私",
      "Save": "保存",
      "Cancel": "取消",
      "Close": "关闭",
      "Delete": "删除",
      "Local-only": "仅本地",
      "Local active": "本地服务已连接",
      "NETWORK & YOUR KEY": "网络与本地密钥",
      "FRIENDS & GROUPS": "好友与分组",
      "DIRECT & OFFLINE (WI-FI / QR)": "局域网直连与离线同步 (Wi-Fi / 二维码)",
      "RECEIVER DEGREE (MAX 3 DEGREES)": "接收层级（最多 3 度关系）",
      "CARD-BACK & PORTFOLIO": "卡背样式与主页",
      "Share profile link": "复制主页链接",
      "Display name…": "显示名称…",
      "Profile link (#u=…) or ID…": "主页链接 (#u=…) 或 ID…",
      "Request": "加好友",
      "Follow": "静默关注",
      "Add friend": "添加好友",
      "Accept request ↔": "接受好友请求 ↔",
      "Request sent ✓": "已发送请求 ✓",
      "Friends ↔ ✓": "互为好友 ↔ ✓",
      "Friends ↔": "互关好友 ↔",
      "Courier (Sync)": "信使（仅同步）",
      "One-Time": "一次性同步",
      "SYNC CONTACTS (BLIND)": "仅同步联系人（盲传）",
      "Courier": "信使",
      "Add Friend ↔": "加为好友 ↔",
      "Offline App ✓": "离线应用就绪 ✓",
      "Scan QR (Camera)": "相机扫二维码",
      "Stop Scanner": "关闭扫码",
      "↔ Mutual": "↔ 互为好友",
      "1st deg": "一度好友",
      "2nd deg": "二度人脉",
      "3rd deg": "三度人脉",
      "Save Layout": "保存布局",
      "Card-Back": "卡背样式",
      "Open in Portfolio ↗": "在主页中打开 ↗",
      "Keep as Bay": "固定到顶栏",
      "Pinned ✓": "已固定 ✓",
      "Link (#u=…)": "链接 (#u=…)",
      "Requests": "好友请求",
      "All": "全部",
      "Mutual ↔": "互关好友 ↔",
      "Friends": "好友",
      "Acquaintances": "熟人",
      "Topics": "主题",
      "World": "全部",
      "Grid-Lock": "锁定网格",
      "Free grid": "自由网格",
      "open": "公开",
      "locked": "已锁定",
      "Direct · Local": "局域网直连",
      "Direct · Wi-Fi": "局域网直连",
      "Offline view": "离线视图",
      "Offline Pairing (QR / Code)": "纯离线配对（二维码 / 同步码）",
      "1. Invite (Create QR)": "1. 生成邀请二维码",
      "2. Paste Answer → Connect": "2. 粘贴回应码 → 建立直连",
      "Paste Invite → Create Answer": "粘贴邀请码 → 生成回应码",
      "Copy Code": "复制同步码",
      "Connect": "连接",
      "Offline Bundle ↓": "导出离线包 ↓",
      "Offline Bundle ↑": "导入离线包 ↑",
      "Ready · auto-links mutual friends on Wi-Fi": "就绪 · 同局域网内自动直连互关好友",
      "Key on 1st post": "首次发布时生成密钥",
      "→ Local to Bay": "→ 存至本地分区",
      "↗ Share to Portfolio": "↗ 发布到个人主页",
      "E2E ✓": "端到端加密 ✓",
      "E2E 🔒": "端到端加密 🔒",
      "Language": "语言",
      "Desk & Filter": "桌面与筛选",
      "Start": "起步",
      "Feed · Guide": "Feed · 指南",
      "Your Empty Desk — Build Your Own Feed": "空白桌面 — 亲手搭建你的信息流",
      "Three calm spaces: \"My Desk\" is your live feed (RSS, open web & tiles) · \"Archive\" privately holds only your own sheets & picks (0% feed noise) · \"Circle\" is your shared portfolio for friends.": "三个安静空间：「我的桌面」是你的实时信息流（RSS、开放网页与卡片）·「归档」仅私密保存你的文档与收藏（零干扰）·「圈子」是支持端到端加密与局域网直连的好友主页。",
      "Welcome to Feed": "欢迎使用 Feed",
    },
    ru: {
      "My Desk": "Мой стол",
      "Archive": "Архив",
      "Collection": "Коллекция",
      "Circle": "Круг",
      "Portfolio": "Портфолио",
      "My Portfolio ↗": "Моё портфолио ↗",
      "Your Portfolio": "Ваше портфолио",
      "Public view": "Публичный вид",
      "Sheet": "Лист",
      "+ Sheet": "+ Лист",
      "Bays": "Разделы",
      "Sources": "Источники",
      "Recipe": "Рецепт",
      "Paper": "Бумага",
      "Format": "Формат",
      "Search": "Поиск",
      "Activity": "Активность",
      "Imprint": "О сервисе",
      "Save": "Сохранить",
      "Cancel": "Отмена",
      "Close": "Закрыть",
      "Delete": "Удалить",
      "Local-only": "Только локально",
      "Local active": "Локально активно",
      "NETWORK & YOUR KEY": "СЕТЬ И ВАШ КЛЮЧ",
      "FRIENDS & GROUPS": "ДРУЗЬЯ И ГРУППЫ",
      "DIRECT & OFFLINE (WI-FI / QR)": "ПРЯМАЯ СВЯЗЬ И ОФЛАЙН (WI-FI / QR)",
      "RECEIVER DEGREE (MAX 3 DEGREES)": "КРУГ ПРИЁМА (ДО 3 СТУПЕНЕЙ)",
      "CARD-BACK & PORTFOLIO": "РУБАШКА КАРТ И ПОРТФОЛИО",
      "Share profile link": "Ссылка на профиль",
      "Display name…": "Имя…",
      "Profile link (#u=…) or ID…": "Ссылка (#u=…) или ID…",
      "Request": "Запрос",
      "Follow": "Тихо читать",
      "Add friend": "В друзья",
      "Accept request ↔": "Принять запрос ↔",
      "Request sent ✓": "Запрос отправлен ✓",
      "Friends ↔ ✓": "Друзья ↔ ✓",
      "Friends ↔": "Друзья ↔",
      "Courier (Sync)": "Курьер (Синк)",
      "One-Time": "Разовый синк",
      "SYNC CONTACTS (BLIND)": "КОНТАКТЫ СИНХРОНИЗАЦИИ (Вслепую)",
      "Courier": "Курьер",
      "Add Friend ↔": "В друзья ↔",
      "Offline App ✓": "Офлайн-приложение ✓",
      "Scan QR (Camera)": "Сканировать QR",
      "Stop Scanner": "Остановить сканер",
      "↔ Mutual": "↔ Взаимно",
      "1st deg": "1-й круг",
      "2nd deg": "2-й круг",
      "3rd deg": "3-й круг",
      "Save Layout": "Сохранить раскладку",
      "Card-Back": "Рубашка",
      "Open in Portfolio ↗": "Открыть в портфолио ↗",
      "Keep as Bay": "Закрепить",
      "Pinned ✓": "Закреплено ✓",
      "Link (#u=…)": "Ссылка (#u=…)",
      "Requests": "Запросы",
      "All": "Все",
      "Mutual ↔": "Друзья ↔",
      "Friends": "Друзья",
      "Acquaintances": "Знакомые",
      "Topics": "Темы",
      "World": "Мир",
      "Grid-Lock": "Фиксация сетки",
      "Free grid": "Свободная сетка",
      "open": "откр.",
      "locked": "скрыто",
      "Direct · Local": "Прямо · Локально",
      "Direct · Wi-Fi": "Прямо · Wi-Fi",
      "Offline view": "Офлайн-режим",
      "Offline Pairing (QR / Code)": "Офлайн-связь без интернета (QR / код)",
      "1. Invite (Create QR)": "1. Пригласить (QR)",
      "2. Paste Answer → Connect": "2. Вставить ответ → Связать",
      "Paste Invite → Create Answer": "Вставить приглашение → Ответ",
      "Copy Code": "Копировать код",
      "Connect": "Подключить",
      "Offline Bundle ↓": "Офлайн-пакет ↓",
      "Offline Bundle ↑": "Импорт пакета ↑",
      "Ready · auto-links mutual friends on Wi-Fi": "Готово · авто-связь с друзьями по Wi-Fi",
      "Key on 1st post": "Ключ при 1-м посте",
      "→ Local to Bay": "→ Локально в раздел",
      "↗ Share to Portfolio": "↗ В портфолио",
      "E2E ✓": "E2E ✓",
      "E2E 🔒": "E2E 🔒",
      "Language": "Язык",
      "Desk & Filter": "Стол и фильтр",
      "Start": "Старт",
      "Feed · Guide": "Feed · Гид",
      "Your Empty Desk — Build Your Own Feed": "Ваш чистый стол — соберите ленту сами",
      "Three calm spaces: \"My Desk\" is your live feed (RSS, open web & tiles) · \"Archive\" privately holds only your own sheets & picks (0% feed noise) · \"Circle\" is your shared portfolio for friends.": "Три спокойных пространства: «Мой стол» — ваша живая лента (RSS, веб и карточки) · «Архив» — только ваши листы и находки (0 % шума) · «Круг» — общее портфолио с E2E-шифрованием и локальной синхронизацией.",
      "Welcome to Feed": "Добро пожаловать в Feed",
      "+ Note": "+ Заметка",
      "Draft": "Черновик",
      "On bay (local)": "В разделе (лок.)",
      "To Sheet": "В лист",
    },
    es: {
      "My Desk": "Mi Mesa",
      "Archive": "Archivo",
      "Collection": "Colección",
      "Circle": "Círculo",
      "Portfolio": "Portafolio",
      "My Portfolio ↗": "Mi Portafolio ↗",
      "Portfolio ↗": "Portafolio ↗",
      "Your Portfolio": "Tu Portafolio",
      "Public view": "Vista pública",
      "Sheet": "Hoja",
      "+ Sheet": "+ Hoja",
      "+ Note": "+ Nota",
      "Bays": "Espacios",
      "Sources": "Fuentes",
      "Recipe": "Receta",
      "Paper": "Papel",
      "Format": "Formato",
      "Search": "Buscar",
      "Imprint": "Aviso legal",
      "Save": "Guardar",
      "Saved ✓": "Guardado ✓",
      "Pin": "Fijar",
      "Pinned": "Fijado",
      "Seen": "Visto",
      "Write": "Escribir",
      "Preview": "Vista previa",
      "Style": "Estilo",
      "Cards": "Tarjetas",
      "Sheets": "Hojas",
      "Draft": "Borrador",
      "On bay (local)": "En espacio (local)",
      "To Sheet": "A Hoja",
      "Cancel": "Cancelar",
      "Close": "Cerrar",
      "Delete": "Eliminar",
      "Open": "Abrir",
      "Network & Your Key": "RED Y TU CLAVE",
      "NETWORK & YOUR KEY": "RED Y TU CLAVE",
      "FRIENDS & GROUPS": "AMIGOS Y GRUPOS",
      "DIRECT & OFFLINE (WI-FI / QR)": "DIRECTO Y SIN RED (WI-FI / QR)",
      "RECEIVER DEGREE (MAX 3 DEGREES)": "GRADO DE RECEPCIÓN (MÁX. 3)",
      "CARD-BACK & PORTFOLIO": "DORSO Y PORTAFOLIO",
      "Local-only": "Solo local",
      "Share profile link": "Compartir enlace de perfil",
      "Request": "Solicitar",
      "Follow": "Seguir",
      "Silent": "Silencioso",
      "2× Close": "2× Cercano",
      "Desk ↗": "Mesa ↗",
      "Friends ↔": "Amigos ↔",
      "Courier (Sync)": "Mensajero (Sync)",
      "One-Time": "Sync único",
      "SYNC CONTACTS (BLIND)": "CONTACTOS DE SYNC (CIEGOS)",
      "Courier": "Mensajero",
      "Add Friend ↔": "Añadir amigo ↔",
      "Offline App ✓": "App sin red ✓",
      "Scan QR (Camera)": "Escanear QR (Cámara)",
      "Stop Scanner": "Cerrar escáner",
      "↔ Mutual": "↔ Mutuo",
      "1st deg": "1.er grado",
      "2nd deg": "2.º grado",
      "3rd deg": "3.er grado",
      "Save Layout": "Guardar diseño",
      "Card-Back": "Dorso",
      "Open in Portfolio ↗": "Abrir en Portafolio ↗",
      "Keep as Bay": "Guardar espacio",
      "Pinned ✓": "Fijado ✓",
      "Link (#u=…)": "Enlace (#u=…)",
      "Requests": "Solicitudes",
      "All": "Todos",
      "Mutual ↔": "Amigos ↔",
      "Friends": "Amigos",
      "Acquaintances": "Conocidos",
      "Topics": "Temas",
      "World": "Mundo",
      "Grid-Lock": "Rejilla fija",
      "Free grid": "Rejilla libre",
      "open": "abiertas",
      "locked": "ocultas",
      "Direct · Local": "Directo · Local",
      "Direct · Wi-Fi": "Directo · Wi-Fi",
      "Offline view": "Vista sin red",
      "Offline Pairing (QR / Code)": "Conexión sin internet (QR / código)",
      "1. Invite (Create QR)": "1. Invitar (Crear QR)",
      "2. Paste Answer → Connect": "2. Pegar respuesta → Conectar",
      "Paste Invite → Create Answer": "Pegar invitación → Respuesta",
      "Copy Code": "Copiar código",
      "Connect": "Conectar",
      "Offline Bundle ↓": "Paquete sin red ↓",
      "Offline Bundle ↑": "Importar paquete ↑",
      "Ready · auto-links mutual friends on Wi-Fi": "Listo · conecta amigos automáticamente por Wi-Fi",
      "Key on 1st post": "Clave al 1.er envío",
      "→ Local to Bay": "→ Guardar en espacio",
      "→ Save to Bay": "→ Guardar en espacio",
      "↗ Share to Portfolio": "↗ Al Portafolio",
      "↗ Portfolio": "↗ Al Portafolio",
      "E2E ✓": "E2E ✓",
      "E2E 🔒": "E2E 🔒",
      "Language": "Idioma",
      "Desk & Filter": "Mesa y filtros",
      "Start": "Inicio",
      "Feed · Guide": "Feed · Guía",
      "Your Empty Desk — Build Your Own Feed": "Tu mesa vacía — construye tu propio feed",
      "Three calm spaces: \"My Desk\" is your live feed (RSS, open web & tiles) · \"Archive\" privately holds only your own sheets & picks (0% feed noise) · \"Circle\" is your shared portfolio for friends.": "Tres espacios serenos: «Mi Mesa» es tu feed vivo (RSS, web abierta y tarjetas) · «Archivo» guarda en privado solo tus hojas y hallazgos (0 % ruido) · «Círculo» es tu portafolio cifrado E2E y sincronizable sin internet.",
      "Welcome to Feed": "Bienvenido a Feed",
    },
    fr: {
      "My Desk": "Mon Bureau",
      "Archive": "Archive",
      "Collection": "Collection",
      "Circle": "Cercle",
      "Portfolio": "Portfolio",
      "My Portfolio ↗": "Mon Portfolio ↗",
      "Portfolio ↗": "Portfolio ↗",
      "Your Portfolio": "Votre Portfolio",
      "Public view": "Vue publique",
      "Sheet": "Feuille",
      "+ Sheet": "+ Feuille",
      "+ Note": "+ Note",
      "Bays": "Espaces",
      "Sources": "Sources",
      "Recipe": "Recette",
      "Paper": "Papier",
      "Format": "Format",
      "Search": "Recherche",
      "Imprint": "Mentions légales",
      "Save": "Enregistrer",
      "Saved ✓": "Enregistré ✓",
      "Pin": "Épingler",
      "Pinned": "Épinglé",
      "Seen": "Lu",
      "Write": "Écrire",
      "Preview": "Aperçu",
      "Style": "Style",
      "Cards": "Cartes",
      "Sheets": "Feuilles",
      "Draft": "Brouillon",
      "On bay (local)": "Sur espace (local)",
      "To Sheet": "Vers Feuille",
      "Cancel": "Annuler",
      "Close": "Fermer",
      "Delete": "Supprimer",
      "Open": "Ouvrir",
      "Network & Your Key": "RÉSEAU ET VOTRE CLÉ",
      "NETWORK & YOUR KEY": "RÉSEAU ET VOTRE CLÉ",
      "FRIENDS & GROUPS": "AMIS ET GROUPES",
      "DIRECT & OFFLINE (WI-FI / QR)": "DIRECT ET HORS LIGNE (WI-FI / QR)",
      "RECEIVER DEGREE (MAX 3 DEGREES)": "DEGRÉ DE RÉCEPTION (MAX 3)",
      "CARD-BACK & PORTFOLIO": "DOS DE CARTE ET PORTFOLIO",
      "Local-only": "Local uniquement",
      "Share profile link": "Partager le lien de profil",
      "Request": "Demander",
      "Follow": "Suivre",
      "Silent": "Discret",
      "2× Close": "2× Proche",
      "Desk ↗": "Bureau ↗",
      "Friends ↔": "Amis ↔",
      "Courier (Sync)": "Coursier (Sync)",
      "One-Time": "Sync unique",
      "SYNC CONTACTS (BLIND)": "CONTACTS DE SYNC (AVEUGLES)",
      "Courier": "Coursier",
      "Add Friend ↔": "Ajouter ami ↔",
      "Offline App ✓": "App hors ligne ✓",
      "Scan QR (Camera)": "Scanner QR (Caméra)",
      "Stop Scanner": "Arrêter scanner",
      "↔ Mutual": "↔ Mutuel",
      "1st deg": "1er degré",
      "2nd deg": "2e degré",
      "3rd deg": "3e degré",
      "Save Layout": "Enregistrer la grille",
      "Card-Back": "Dos de carte",
      "Open in Portfolio ↗": "Ouvrir dans Portfolio ↗",
      "Keep as Bay": "Garder l'espace",
      "Pinned ✓": "Épinglé ✓",
      "Link (#u=…)": "Lien (#u=…)",
      "Requests": "Demandes",
      "All": "Tous",
      "Mutual ↔": "Amis ↔",
      "Friends": "Amis",
      "Acquaintances": "Connaissances",
      "Topics": "Sujets",
      "World": "Monde",
      "Grid-Lock": "Grille fixe",
      "Free grid": "Grille libre",
      "open": "ouvertes",
      "locked": "masquées",
      "Direct · Local": "Direct · Local",
      "Direct · Wi-Fi": "Direct · Wi-Fi",
      "Offline view": "Vue hors ligne",
      "Offline Pairing (QR / Code)": "Connexion hors ligne (QR / code)",
      "1. Invite (Create QR)": "1. Inviter (Créer QR)",
      "2. Paste Answer → Connect": "2. Coller réponse → Connecter",
      "Paste Invite → Create Answer": "Coller invitation → Réponse",
      "Copy Code": "Copier le code",
      "Connect": "Connecter",
      "Offline Bundle ↓": "Paquet hors ligne ↓",
      "Offline Bundle ↑": "Importer paquet ↑",
      "Ready · auto-links mutual friends on Wi-Fi": "Prêt · relie automatiquement vos amis en Wi-Fi",
      "Key on 1st post": "Clé au 1er envoi",
      "→ Local to Bay": "→ Enregistrer sur espace",
      "→ Save to Bay": "→ Enregistrer sur espace",
      "↗ Share to Portfolio": "↗ Vers Portfolio",
      "↗ Portfolio": "↗ Vers Portfolio",
      "E2E ✓": "E2E ✓",
      "E2E 🔒": "E2E 🔒",
      "Language": "Langue",
      "Desk & Filter": "Bureau et filtres",
      "Start": "Début",
      "Feed · Guide": "Feed · Guide",
      "Your Empty Desk — Build Your Own Feed": "Votre bureau vide — construisez votre propre flux",
      "Three calm spaces: \"My Desk\" is your live feed (RSS, open web & tiles) · \"Archive\" privately holds only your own sheets & picks (0% feed noise) · \"Circle\" is your shared portfolio for friends.": "Trois espaces calmes : « Mon Bureau » est votre flux vivant (RSS, web ouvert et cartes) · « Archive » garde en privé vos feuilles et trouvailles (0 % bruit) · « Cercle » est votre portfolio chiffré E2E et synchronisable hors ligne.",
      "Welcome to Feed": "Bienvenue dans Feed",
    },
  };

  function t(de, en) {
    if (currentLang === "de") return de;
    if (currentLang === "en") return en;
    const dict = PHRASES[currentLang];
    if (dict && Object.prototype.hasOwnProperty.call(dict, en)) return dict[en];
    return en;
  }

  // Exact static HTML element translations (DE originals are preserved on first run for instant DE <-> EN toggle!)
  const STATIC_TEXT = {
    "#kreis-btn-lbl": "Circle",
    "#kreis-drawer-title": "Circle",
    "#btn-src-open-kreis": "Circle →",
    "#src-kreis-hint": "Friends, requests & identity",
    "#btn-hud-search .hud-search-lbl": "Search",
    "#btn-hud-new-note": "+ Note",
    "#btn-hud-privacy": "Imprint",
    "#btn-src-fresh-start": "Fresh Start",
    "#btn-src-load-demos": "Load Demo Bays",
    "#btn-edit-active": "Sources",
    "#btn-foto-toggle": "Photo",
    "#paper-toggle-lbl": "Paper",
    "#paper-popover .shelf-head-slim .mono": "PAPER",
    '#paper-builtin-grid [data-paper-preset="dark"] span:last-child': "Night",
    '#paper-builtin-grid [data-paper-preset="zeitung"] span:last-child': "Newsprint",
    "#paper-saved-sec .bp-head .mono": "CUSTOM PAPERS",
    ".paper-builder-sec .rd-row-between .mono": "CUSTOM MIX",
    "#btn-rd-dlens-edit": "Mix ▸",
    "#btn-dl-random": "Random",
    '#dl-media-switch [data-dl-media="full"]': "Full",
    '#dl-media-switch [data-dl-media="soft"]': "Soft",
    '#dl-media-switch [data-dl-media="mono"]': "B/W",
    '#dl-media-switch [data-dl-media="tint"]': "Tint",
    '#dl-fx-switch [data-dl-fx="none"]': "Flat",
    '#dl-fx-switch [data-dl-fx="grain"]': "Grain",
    '#rd-override-toggles [data-ro="allowColors"] + span': "Colors",
    '#rd-override-toggles [data-ro="allowTextures"] + span': "Patterns",
    '#rd-override-toggles [data-ro="allowFonts"] + span': "Fonts",
    "#btn-dl-save": "+ Save",
    "#btn-pb-auto": "Place now",
    "#btn-pb-cancel": "Cancel",
    ".shelf-feed-sec .bp-head .mono:first-child": "FEED & PROXIMITY",
    '#social-radius-bar [data-sr="0"]': "Friends",
    '#social-radius-bar [data-sr="33"]': "Acquaintances",
    '#social-radius-bar [data-sr="67"]': "Topics",
    '#social-radius-bar [data-sr="100"]': "World",
    "#btn-trace-drawer span:first-child": "Activity",
    "#btn-origin-back": "← Return",
    "#btn-origin-save": "+ Save Bay",
    "#shelf-toggle-lbl": "Desk & Filter",
    ".hud-hint": "Drag · / Search · N Tile · R Flip · V Paper",
    "#trace-drawer .rd-lbl": "Activity",
    '#td-tabs [data-td-tab="discussions"]': "Discussions",
    '#td-tabs [data-td-tab="interacted"]': "Interacted",
    '#td-tabs [data-td-tab="seen"]': "Read",
    "#btn-src-tab-sources": "Sources",
    "#btn-src-open-recipe": "Recipe",
    "#btn-src-rss-refresh-all": "Refresh ↻",
    "#btn-src-omni-go": "Dig",
    "#btn-src-omni-sub": "+ Sub",
    "#src-backup-details > summary": "System · Backup, Demo & Import",
    "#btn-src-wipe-local": "Wipe data",
    "#btn-src-xml-import": "Import XML",
    "#btn-src-privacy": "Privacy & Imprint",
    "#src-local-media-lbl": "Local Media Library (FLAC / MP3 / WAV / MP4 · strictly local)",
    "#btn-src-local-media-save": "Link folder",
    "#src-adapters-details details > summary": "API keys (Discogs, YouTube, Freesound · local)",
    "#csp-title": "Add to Bay / Collection",
    ".csp-opt-row span": "Absorb topics into recipe",
    "#spaces-drawer .rd-head .rd-lbl": "Bays",
    '#sp-new-kind option[value="collection"]': "Collection",
    '#sp-new-kind option[value="feed"]': "Live Feed",
    "#sp-quick-create-form button[type='submit']": "+ Create",
    "#btn-rd-open-sources": "Sources",
    "#btn-rd-tab-recipe": "Recipe",
    "#btn-export-space-bundle": "Bundle ↓",
    "#btn-share-recipe": "Share",
    "#rd-digs-lbl": "Digs · Searched Terms",
    "#rd-digs-hint": "multi-word stays intact",
    "#btn-rd-add-dig": "Dig",
    '#rd-pin-steer-sec [data-rd-pin-algo="anchor"]': "Off",
    '#rd-pin-steer-sec [data-rd-pin-algo="soft"]': "Soft",
    '#rd-pin-steer-sec [data-rd-pin-algo="strong"]': "Strong",
    "#btn-add-group": "+ Group",
    "#btn-rd-fmt-all": "All",
    '#rd-mode-switch [data-mode="fixed"]': "Fixed (shared)",
    '#rd-mode-switch [data-mode="adaptive"]': "Adaptive",
    "#rd-advanced-details > summary": "Fine-tuning · Substance & Mode",
    "#btn-fork-space": "Duplicate",
    "#btn-delete-space": "Delete Bay",
    '#sel-popover [data-sel-act="sheet"]': "→ Sheet",
    '#sel-popover [data-sel-act="note"]': "Note",
    '#art-frame-switch [data-art-frame="matte"]': "Matte",
    '#art-frame-switch [data-art-frame="bleed"]': "Full Bleed",
    '#art-tone-switch [data-art-tone="warm"]': "Warm",
    '#art-tone-switch [data-art-tone="paper"]': "White",
    '#art-tone-switch [data-art-tone="night"]': "Night",
    '#art-vis-switch [data-art-vis="anon"]': "Anonymous",
    '#art-vis-switch [data-art-vis="e2ee"]': "Friends",
    '#art-vis-switch [data-art-vis="public"]': "With Name",
    "#btn-art-import": "Add to my desk",
    "#btn-art-download": "Download PNG",
    "#btn-art-copy-png": "Copy PNG",
    "#btn-art-share-link": "Share Link",
  };

  const STATIC_PLACEHOLDERS = {
    "#dl-save-name": "Name for this paper…",
    "#src-omni-inp": "Keyword, URL, r/subreddit, @user@host, or feed…",
    "#src-local-media-dir": "~/Music or local folder path…",
    "#src-xml-inp": "Paste <rss>… or <feed>… XML",
    "#csp-new-name": "+ New collection…",
    "#sp-search-inp": "Filter bays…",
    "#sp-new-name-inp": "New bay or collection…",
    "#rd-name": "Bay name…",
    "#rd-new-dig": "Dig a topic or full name (e.g. Slavoj Žižek)…",
    "#rd-new-tag": "#topic or full phrase (e.g. #dub-techno, Slavoj Žižek)…",
    "#qs-input": "Search articles, authors, #tags, or bays…",
  };

  const STATIC_TITLES = {
    "#btn-spaces-overview": "Manage all bays & collections",
    "#btn-edit-active": "Manage RSS/Atom feeds, web links & archive sources",
    "#btn-foto-toggle": "Silent Light-Table — hide text, uncropped images on any paper",
    "#btn-paper-toggle": "Paper presets, Night mode & custom paper builder (key V)",
    "#btn-floor-down": "Zoom in: Stacks → Desk → Depth (wheel up / pinch out / E)",
    "#btn-floor-up": "Zoom out: Depth → Desk → Stacks & Decks (wheel down / pinch in / Q)",
    "#btn-grid-center": "Center on origin (key C)",
    "#btn-shelf-toggle": "Desk grid, proximity, pins, recipe & trail",
    "#btn-hud-search": "Quick search (/)",
    "#btn-hud-privacy": "Imprint (§ 5 DDG) & Privacy (GDPR)",
  };

  const savedDeText = new Map();
  const savedDePh = new Map();
  const savedDeTitle = new Map();

  function applyStaticDom() {
    const rtl = isRtl();
    document.documentElement.lang = currentLang;
    document.documentElement.dir = rtl ? "rtl" : "ltr";
    if (document.body) document.body.classList.toggle("is-rtl", rtl);
    document.title = t(
      "Feed — Geordnetes 2D-Grid × Unendliche Stockwerke",
      "Feed — Ordered 2D Grid × Infinite Layers"
    );
    const en = isEn();

    for (const [sel, enVal] of Object.entries(STATIC_TEXT)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDeText.has(sel)) savedDeText.set(sel, el.textContent);
      el.textContent = en ? t(savedDeText.get(sel), enVal) : savedDeText.get(sel);
    }
    for (const [sel, enVal] of Object.entries(STATIC_PLACEHOLDERS)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDePh.has(sel)) savedDePh.set(sel, el.getAttribute("placeholder") || "");
      el.setAttribute("placeholder", en ? t(savedDePh.get(sel), enVal) : savedDePh.get(sel));
    }
    for (const [sel, enVal] of Object.entries(STATIC_TITLES)) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (!savedDeTitle.has(sel)) savedDeTitle.set(sel, el.getAttribute("title") || "");
      el.setAttribute("title", en ? t(savedDeTitle.get(sel), enVal) : savedDeTitle.get(sel));
    }

    // Topbar Fächer / Bays button label prefix while keeping live count span intact
    const spBtn = document.getElementById("btn-spaces-overview");
    if (spBtn && spBtn.firstChild && spBtn.firstChild.nodeType === 3) {
      spBtn.firstChild.textContent = `${t("Fächer", "Bays")} (`;
    }
    // Shelf search link preserving <kbd>/</kbd>
    const shSearch = document.getElementById("btn-shelf-search");
    if (shSearch && shSearch.firstChild && shSearch.firstChild.nodeType === 3) {
      shSearch.firstChild.textContent = `${t("Suchen", "Search")} `;
    }
    // Quick-Search footer hint
    const qsFootSpan = document.querySelector(".qs-foot span:first-child");
    if (qsFootSpan) qsFootSpan.textContent = en ? "↑↓ select · Enter jump" : "↑↓ wählen · Enter springen";

    // v72 Unified Sources Drawer labels
    const hideDemoSpan = document.querySelector("#toggle-hide-demos + span");
    if (hideDemoSpan) hideDemoSpan.innerHTML = en ? 'Hide starter cards <span class="muted sm">(your sources only)</span>' : 'Demo-Karten ausblenden <span class="muted sm">(nur eigene Quellen)</span>';
    const shareTagSpan = document.querySelector("#toggle-share-spatial-tags + span");
    if (shareTagSpan) {
      const subEl = shareTagSpan.querySelector("#src-spatial-sig-lbl");
      if (shareTagSpan.firstChild && shareTagSpan.firstChild.nodeType === 3) {
        shareTagSpan.firstChild.textContent = en ? "Share tag sharpening " : "Tag-Schärfen teilen ";
      }
      if (subEl && !subEl.textContent.includes("aktiv") && !subEl.textContent.includes("active")) {
        subEl.textContent = en ? "(Opt-in · public)" : "(Opt-in · öffentlich)";
      }
    }
    const xmlSum = document.querySelector("#src-backup-details details > summary");
    if (xmlSum) xmlSum.textContent = en ? "Paste offline XML directly" : "Offline-XML direkt einfügen";

    // v115 Recipe Tab static headings (360° Audit -> Pins -> Digs -> Topics -> Freshness; rest inside Fine-tuning)
    const rdHeads = document.querySelectorAll("#rd-pane-tuning > .rd-section .rd-lbl");
    const enRd = ["360° Algo Audit", "Pins steer feed", "Digs · Searched Terms", "Topics (#Tags)", "Freshness"];
    const deRd = ["360° Algo-Bilanz", "Pins beeinflussen Feed", "Digs · Gesuchte Begriffe", "Themen (#Tags)", "Aktualität"];
    rdHeads.forEach((el, i) => {
      if (enRd[i]) el.textContent = en ? enRd[i] : deRd[i];
    });
    const radarLbl = document.querySelector("#rd-radar-lbl");
    if (radarLbl) radarLbl.textContent = en ? "Context Radar · on this desk" : "Kontext-Radar · dieser Tisch";
    const radarHint = document.querySelector("#rd-radar-hint");
    if (radarHint) radarHint.textContent = en ? "+ more · − less" : "+ mehr · − weniger";
    const advHeads = document.querySelectorAll("#rd-advanced-details > .rd-section .rd-lbl");
    const enAdv = ["Substance", "Feed Mode", "People & Profiles"];
    const deAdv = ["Substanz", "Feed-Modus", "Leute & Profile"];
    advHeads.forEach((el, i) => {
      if (enAdv[i]) el.textContent = en ? enAdv[i] : deAdv[i];
    });
    const advSum = document.querySelector("#rd-advanced-details > summary");
    if (advSum) {
      advSum.textContent = en ? "Fine-tuning · Substance & Mode" : "Feinjustierung · Substanz & Modus";
    }
    const freshLabels = document.querySelectorAll("#rd-freshness + .rd-row-between span");
    const enFresh = ["Timeless", "Fresh"];
    const deFresh = ["Zeitlos", "Frisch"];
    freshLabels.forEach((el, i) => {
      if (enFresh[i]) el.textContent = en ? enFresh[i] : deFresh[i];
    });
    const subLabels = document.querySelectorAll("#rd-substance + .rd-row-between span");
    const enSub = ["Light", "Balanced", "Deep"];
    const deSub = ["Leicht", "Ausgewogen", "Tief"];
    subLabels.forEach((el, i) => {
      if (enSub[i]) el.textContent = en ? enSub[i] : deSub[i];
    });
    const starterSum = document.querySelector("#src-starter-feeds")?.closest("details")?.querySelector("summary");
    if (starterSum) starterSum.textContent = en ? "Examples · open feeds" : "Beispiele · offene Feeds";
    const spBundleLbl = document.querySelector('#spaces-drawer label[title*="Paket"], #spaces-drawer label:has(#sp-import-bundle-file)');
    if (spBundleLbl && spBundleLbl.firstChild && spBundleLbl.firstChild.nodeType === 3) {
      spBundleLbl.firstChild.textContent = en ? "Bundle ↑" : "Paket ↑";
    }

    // Paper builder dial labels
    const dialLabels = document.querySelectorAll("#rd-dlens-workbench .shelf-dial-row > .mono");
    const enDials = ["Type", "Media", "Texture"];
    const deDials = ["Schrift", "Medien", "Textur"];
    dialLabels.forEach((el, i) => {
      if (enDials[i]) el.textContent = en ? enDials[i] : deDials[i];
    });
    const colorChips = document.querySelectorAll("#rd-dlens-workbench .fss-color-chip");
    const enCols = ["Base", "Card", "Ink", "Accent"];
    const deCols = ["Grund", "Karte", "Tinte", "Akzent"];
    colorChips.forEach((lbl, i) => {
      const last = lbl.lastChild;
      if (last && last.nodeType === 3 && enCols[i]) last.textContent = en ? enCols[i] : deCols[i];
    });

    // Update DE/EN toggle pills active state
    document.querySelectorAll("[data-set-lang]").forEach((btn) => {
      const on = btn.dataset.setLang === currentLang;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });

    // Update legal footer badge & Blatt mode tab
    const legBadge = document.querySelector(".src-legal-foot .mono");
    if (legBadge) legBadge.textContent = en ? "AGPL-3.0 · Local" : "AGPL-3.0 · Lokal";
    const sheetBtn = document.getElementById("btn-mode-sheet");
    if (sheetBtn) {
      sheetBtn.textContent = t("Blatt", "Sheet");
      sheetBtn.title = en
        ? "Full-screen Sheet (Markdown & LaTeX block editor + card database)"
        : "Vollbild-Blatt (Block-Editor mit Markdown, LaTeX & Karten-Datenbank)";
    }
  }

  // Idiomatic English translations for built-in spaces & curated starter cards
  const EN_SPACES = {
    "live-netz": { name: "Live Web", groups: { "Offenes Netz": "Open Web", Rausfiltern: "Filter Out" } },
    "fashion-editorial": { name: "Fashion · 032c", groups: { "Atelier & Print": "Atelier & Print", "Runway & Form": "Runway & Form", "0% Hype": "0% Hype" } },
    "anime-cyber": { name: "Anime · 90s Cyber", groups: { "Nihei & Megastruktur": "Nihei & Megastructure", "Sakuga & Sound": "Sakuga & Sound", "0% Drama": "0% Drama" } },
    "kpop-live": { name: "K-Pop Live (0% Drama)", groups: { "Mein Kern": "Core", Nachbarn: "Neighbors", "0% Drama": "0% Drama" } },
    werkstatt: { name: "Workshop", groups: { "Audio & DSP": "Audio & DSP", "Local-First & UI": "Local-First & UI", Rausfiltern: "Filter Out" } },
    "archiv-regal": { name: "Archive Shelf", groups: { "Bücher & Quellen": "Books & Sources", "Audio & Technik": "Audio & Craft", Rausfiltern: "Filter Out" } },
    wohnzimmer: { name: "Living Room (E2EE)", groups: { "Enge Freunde": "Close Friends" } },
  };

  const EN_CARDS = {
    "ia-byte-magazine-1975-09": {
      cluster: "Computer Archive",
      source: "Archive · Magazine (1975)",
      body: "The very first issue of BYTE from the Internet Archive: homebrew computers, schematics, and honest craft long before app stores.",
      artifact: "archive.org · 1975 · 22 Files (PDF / Full Text)",
    },
    "ia-whole-earth-1969": {
      cluster: "Cybernetics & Systems",
      source: "Archive · Book (1969)",
      body: "The grandfather of curated tool catalogs: book recommendations, cybernetics, craft, and direct references instead of algorithmic ad-feeds.",
    },
    "fa-032c-berlin": {
      meta: "18m ago · Print Note",
      title: "032c Berlin — Brutalist Tailoring, Heavy Newsprint & Culture Dossiers",
      body: "Why 032c works between St. Agnes concrete, Swiss grid typography, and ready-to-wear: zero glossy ad-speak, sharp type, and real references.",
      artifact: "032c · Print & Space · Berlin",
    },
    "fa-balenciaga-couture": {
      meta: "42m ago · Runway",
      title: "Balenciaga Couture — Sculpted Shoulders, Trompe-l'œil & Architectural Volume",
      body: "From Cristóbal Balenciaga's 1957 sack silhouettes to Demna's extreme proportions: fabric treated like cast concrete and bodywork, never decoration.",
    },
    "fa-demna-silhouette": {
      meta: "2h ago · Pattern Study",
      source: "Fashion · Archive",
      title: "From Margiela 1997 to Balenciaga: Anatomy of the Exaggerated Shoulder Line",
      body: "Hidden internal padding, shifted sleeve pitch, and heavy felted wool — how pattern construction lets a coat stand like architecture.",
      artifact: "Pattern Archive · 1997–2025",
    },
    "fa-dazed-visual": {
      meta: "3h ago · Essay",
      title: "Dazed, AnOther & 032c: Why Direct Flash and Matte Paper Age More Honestly",
      body: "Tip for this space: under Sources you can subscribe to Dazed & AnOther live RSS in 1 click and bind them straight to Fashion · 032c.",
      artifact: "Editorial · Live RSS Ready",
    },
    "fa-rick-brutalism": {
      meta: "4h ago · Object Study",
      title: "Monochrome Brutalism: Form, Sole Architecture & Material Weight Over Logos",
      body: "Black horsehide, raw crepe soles, washed heavy cotton — a quiet aesthetic built on silhouette and wear instead of seasonal hype.",
      artifact: "Material Study · Monochrome",
    },
    "fa-miyake-pleats": {
      meta: "5h ago · 1993",
      source: "Fashion · Textile",
      title: "Issey Miyake Pleats Please (1993): Thermal Folding as Industrial Craft",
      body: "Cut oversized first, then heat-pressed into permanent pleats — one single material principle that stays weightless, architectural, and timeless.",
      artifact: "Textile Archive · 1993",
    },
    "an-nihei-blame": {
      meta: "15m ago · Manga Study",
      title: "Tsutomu Nihei — BLAME!: Endless Megastructure, Concrete Silence & Zero-Dialogue Pacing",
      body: "Killy walks across hundreds of pages of kilometer-high shafts without speaking a word. Nihei's architectural training turns every spread into dense black ink space.",
    },
    "an-lain-wired": {
      meta: "38m ago · 1998",
      title: "Serial Experiments Lain (1998) — Powerline Hum, CRT Flicker & Net Identity",
      body: "No other 90s anime captures the quiet 60Hz hum of neighborhood transformers, stark daylight shadows, and the fading membrane between bedroom and Wired.",
    },
    "an-gits-1995": {
      meta: "1h ago · 1995",
      title: "Ghost in the Shell (1995) — Kenji Kawai's Choirs & Rain-Soaked Kowloon Interludes",
      body: "The three-minute boat sequence without a single line of dialogue: hand-painted cel backgrounds, wet asphalt reflections, and stark choral percussion.",
    },
    "an-texhnolyze": {
      meta: "2h ago · 2003",
      title: "Texhnolyze (2003) & Ergo Proxy — 12 Minutes Without Dialogue in Late-Cel Cyber-Noir",
      body: "Opening episode: eleven full minutes of shadow, dust, and mechanical noise — uncompromising atmosphere instead of exposition dumps.",
    },
    "an-nihei-biomega": {
      meta: "3h ago · Manga Craft",
      title: "Tsutomu Nihei — Biomega & ABARA: Kinetic Ink Speedlines & Brutalist Infrastructure",
      body: "Heavy motorcycles across fractured concrete bridges, raw crosshatching, and biomechanical silhouettes — ink as raw kinetic force instead of sterile vectors.",
    },
    "an-angels-egg": {
      meta: "4h ago · 1985",
      title: "Angel's Egg (1985) & Akira (1988) — Hand-Painted Cel Lighting & True 24fps Sakuga",
      body: "From Yoshitaka Amano's gothic watercolor skies to Akira's hand-drawn tail-light trails: why analog cel photography carries an irreplaceable physical weight.",
    },
    "kp-bts-encore": {
      meta: "3m ago",
      source: "Public · Stage",
      title: "BTS UNPLUGGED Encore — Raw Microphone Without Backing Track (Seoul)",
      body: "Just dropped: 4-part live vocal harmonies completely unedited. Zero autotune — surfaced straight to center by your recipe.",
    },
    "kp-bts-choreo": {
      meta: "48m ago",
      title: "BTS Practice Room: Polyrhythm Shift in the Bridge (0.75×)",
      body: "Beat-by-beat footwork locked to the snare — clean practice-room camera with zero frantic TV cuts.",
    },
    "kp-bts-studio": {
      meta: "2h ago",
      title: "BTS Backstage Log: Analog Juno-106 Pad for the New B-Side",
      body: "Short 90-second look straight from the late-night studio synth rack with zero PR polish.",
    },
    "kp-bp-liveband": {
      meta: "22m ago",
      title: "Blackpink Live-Band Arrangement: Rock Outro with Real Drums",
      body: "The touring band hits the finale twice as hard as the studio cut — crystal-clear soundboard recording.",
    },
    "kp-bp-choreo": {
      meta: "3h ago",
      title: "Blackpink Lighting & Camera Choreo: Why the Cut Feels So Precise",
      body: "Timecode-locked camera rigs synced to eighth-note drops — a masterclass in live stage direction.",
    },
    "kp-nj-unplugged": {
      meta: "2h ago",
      title: "NewJeans Acoustic Session: Rhodes Piano + Quiet 2-Step Drums",
      body: "Intimate 15-minute session built around warm Fender Rhodes chords instead of stadium loudness.",
    },
    "kp-drama-demo": {
      cluster: "Drama (filtered)",
      title: "SCANDAL?! Smiled 0.4 Seconds Too Late — Fanwar Escalates!!",
      body: "Demo for negative weights: pushed to the far edge and filtered out via #drama -1.5 — never in your center.",
    },
    "col-kpop-sound-study": {
      title: "Why BTS Sounds So Warm Live: 3 Clips Stitched Together",
    },
    "cur-tarek-on-bts": {
      title: "Tarek on BTS Encore: Why the Raw Mic Doesn't Clip at 02:14",
      body: "Listen closely to the transients at 02:14: there's a gentle optical compressor ahead of the converter — keeping all four voices three-dimensional.",
    },
    "wk-arxiv-tpt": {
      title: "Topology-Preserving Transform (TPT) for Analog Filters Without 1-Sample Delay",
      body: "Clean trapezoidal integration for virtual-analog ladder filters — stable under rapid cutoff modulation.",
    },
    "wk-zdf-rust": {
      title: "Zero-Delay Feedback Filter in 90 Lines of Rust — Zero Zipper Noise",
      body: "Lock-free parameter smoothing + TPT state-variable filter with clean unit tests.",
    },
    "wk-hardware": {
      title: "Heavy Brass Encoders + E-Ink Instead of Yet Another Touchscreen",
      body: "Tactile detents you can operate blind — why physical tools age better than glossy slabs of glass.",
    },
    "wk-local-vault": {
      title: "HKDF Subkeys Over a Blind Drop-Box for Local-First Sync",
      body: "Deterministic local encryption with zero server-side knowledge of your notes or spaces.",
    },
    "wk-spatial-grid": {
      title: "Ordered 2D Grid × Infinite Layers Instead of a 1D Endless Slot Machine",
      body: "Spatial memory lets you place ideas beside each other instead of drowning them in chronological scroll.",
    },
    "lnk-nadia-medium": {
      title: "Software Like a Good Bicycle Instead of a Casino",
      body: "Tools should leave you clearer than when you arrived — calm, repairable, and owned by the person using them.",
    },
    "fr-mira-walk": {
      title: "Fog Over the Canal — 35mm Walk Before 7 AM",
      body: "Quiet rolls of HP5 before the city wakes up.",
    },
    "fr-jonas-bread": {
      title: "78% Hydration Sourdough Without the Pancake Effect",
      body: "Two gentle coil folds and a cold retard make all the difference.",
    },
    "fr-lena-loop": {
      title: "12-Minute Tape Loop from an Old Upright Piano & Rain",
      body: "Recorded onto a half-speed cassette deck with the window cracked open.",
    },
    "fr-mira-pattern": {
      title: "Christopher Alexander (1977): Why Spaces Need Thresholds",
      body: "Rooms feel calm when transitions between public and private are legible.",
    },
  };

  const deSpaceSnap = new Map();
  const deCardSnap = new Map();

  const BUILTIN_SPACE_LABELS = {
    "mein-tisch": {
      de: "Mein Tisch",
      en: "My Desk",
      es: "Mi Mesa",
      fr: "Mon Bureau",
      fa: "میز من",
      zh: "我的桌面",
      ru: "Мой стол",
    },
    schreibtisch: {
      de: "Archiv",
      en: "Archive",
      es: "Archivo",
      fr: "Archive",
      fa: "بایگانی",
      zh: "归档",
      ru: "Архив",
    },
  };

  function localizeData(DATA, spaces) {
    const en = isEn();
    if (DATA && Array.isArray(DATA.cards)) {
      for (const c of DATA.cards) {
        if (!c || !c.id) continue;
        if (c.id === "starter-welcome") {
          c.cluster = t("Start", "Start");
          c.author = t("Feed · Leitfaden", "Feed · Guide");
          c.title = t("Dein leerer Tisch — baue deinen Feed selbst", "Your Empty Desk — Build Your Own Feed");
          c.body = t(
            "Drei ruhige Räume: „Mein Tisch“ ist dein offener Feed (RSS, Web & eigene Kacheln) · „Archiv“ sammelt privat nur deine eigenen Blätter & Funde (0 % Zulauf) · „Kreis“ ist dein geteiltes Portfolio für Freunde.",
            'Three calm spaces: "My Desk" is your live feed (RSS, open web & tiles) · "Archive" privately holds only your own sheets & picks (0% feed noise) · "Circle" is your shared portfolio for friends.'
          );
          continue;
        }
        if (!EN_CARDS[c.id]) continue;
        if (!deCardSnap.has(c.id)) {
          deCardSnap.set(c.id, {
            title: c.title,
            body: c.body,
            meta: c.meta,
            source: c.source,
            artifact: c.artifact,
            cluster: c.cluster,
          });
        }
        const src = en ? { ...deCardSnap.get(c.id), ...EN_CARDS[c.id] } : deCardSnap.get(c.id);
        Object.assign(c, src);
      }
    }
    const lists = [DATA && DATA.defaultSpaces, spaces].filter(Array.isArray);
    for (const arr of lists) {
      for (const sp of arr) {
        if (!sp || !sp.id) continue;
        const bi = BUILTIN_SPACE_LABELS[sp.id];
        if (bi) {
          const allKnown = Object.values(bi);
          if (allKnown.includes(sp.name) || sp.name === "Schreibtisch" || sp.name === "Personal Desk") {
            sp.name = bi[currentLang] || bi.en;
          }
          continue;
        }
        if (!EN_SPACES[sp.id]) continue;
        if (!deSpaceSnap.has(sp.id)) {
          deSpaceSnap.set(sp.id, {
            name: sp.name,
            groups: (sp.tagGroups || []).map((g) => g.name),
          });
        }
        const orig = deSpaceSnap.get(sp.id);
        const enDef = EN_SPACES[sp.id];
        if (en) {
          if (sp.name === orig.name) sp.name = enDef.name;
          for (const g of sp.tagGroups || []) {
            if (enDef.groups && enDef.groups[g.name]) g.name = enDef.groups[g.name];
          }
        } else {
          if (sp.name === enDef.name) sp.name = orig.name;
          (sp.tagGroups || []).forEach((g, idx) => {
            if (orig.groups[idx] && enDef.groups && enDef.groups[orig.groups[idx]] === g.name) {
              g.name = orig.groups[idx];
            }
          });
        }
      }
    }
  }

  function setLang(next, onChanged) {
    const clean = normalizeLang(next) || "en";
    currentLang = clean;
    try { localStorage.setItem(STORAGE_KEY, clean); } catch {}
    applyStaticDom();
    if (typeof onChanged === "function") onChanged(clean);
  }

  window.FEED_I18N = {
    LANGS: SUPPORTED_LANGS.slice(),
    LANG_META,
    getLang: () => currentLang,
    getLangToast: () => (LANG_META[currentLang] && LANG_META[currentLang].toast) || "Language: English",
    isEn,
    isRtl,
    t,
    setLang,
    applyStaticDom,
    localizeData,
  };
})();
