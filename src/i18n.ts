/**
 * Every message users see, in Uzbek (Latin script), Russian and English.
 *
 * English is the reference: Uzbek and Russian must have exactly its keys, and each message must
 * keep the numbers, HTML tags and commands that the English one shows (i18n.test.ts checks this).
 * Values are inserted as they are, so callers escape anything that came from outside, such as
 * titles and quotes. Uzbek uses ‘ (U+2018) in o‘ and g‘, and ’ (U+2019) as the tutuq belgisi.
 */

export const LANGUAGES = ["uz", "ru", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language);
}

/** Telegram's language_code for the user's app: uz gives Uzbek, ru Russian, anything else English. */
export function languageFromTelegram(code: string | undefined): Language {
  const base = code?.trim().toLowerCase().split(/[-_]/)[0];
  return base === "uz" || base === "ru" ? base : "en";
}

/** Button labels, each in its own language so that anyone can find theirs. */
export const LANGUAGE_NAMES: Record<Language, string> = { uz: "🇺🇿 O‘zbekcha", ru: "🇷🇺 Русский", en: "🇬🇧 English" };

/** Asked in all three languages, since the user may not read the one the bot uses now. */
export const LANGUAGE_PROMPT = "🌐 Tilni tanlang · Выберите язык · Choose your language";

const LOCALES: Record<Language, string> = { uz: "uz-Latn-UZ", ru: "ru-RU", en: "en-US" };
const number = (value: number, language: Language) => value.toLocaleString(LOCALES[language]);

const enPlural = (n: number, one: string, other: string) => (n === 1 ? one : other);
const russianRules = new Intl.PluralRules("ru-RU");
/** Russian nouns after a number: 1 поиск, 2 поиска, 5 поисков (and 21 поиск, 22 поиска, 25 поисков). */
function ruPlural(n: number, one: string, few: string, many: string): string {
  const form = russianRules.select(n);
  return form === "one" ? one : form === "few" ? few : many;
}
const ruSearches = (n: number) => ruPlural(n, "поиск", "поиска", "поисков");
const ruFreeSearches = (n: number) => ruPlural(n, "бесплатный поиск", "бесплатных поиска", "бесплатных поисков");

const en = {
  // Help and the media pipeline (bot.ts)
  welcome: (free: number) => `🎬 <b>Movie Shazam</b>

Send me a screenshot, a short video, or a public Instagram Reel / YouTube link and I'll try to identify the movie or TV series.

Works best when the frame shows a face, a distinctive set, or on-screen text. If I'm not sure, I'll say so rather than guess.

🎁 You get ${free} free ${enPlural(free, "search", "searches")}, and a search is used only when I find the movie. /balance shows what's left, /buy adds more with Telegram Stars, and /terms explains the rules.

<i>Longer videos: I analyze the first two minutes automatically. Uploaded files: up to 20 MB. Private or restricted links may need to be uploaded instead.</i>`,
  languageChosen: "✅ I'll reply in English.",
  sendMedia: "📸 Send a screenshot, a video, or a public Instagram Reel / YouTube link. Longer videos use their first two minutes.",
  imageTooLarge: "Please send an image smaller than 10 MB, or send it as a photo.",
  videoTooLarge: "Please upload a file smaller than 20 MB, or send a public Instagram / YouTube link. Longer videos are analyzed using their first two minutes.",
  busy: "⏳ I'm processing other requests. Please try again in a moment.",
  slowDown: (seconds: number) => `⏳ Slow down a moment — try again in ${seconds}s.`,
  lookingAtFrame: "🔍 Looking at that frame…",
  downloadingClip: "🎞️ Downloading the clip and checking several frames…",
  videoTrimmed: "✂️ This video is longer than two minutes. I’m analyzing the first two minutes automatically.",
  readingLocally: "🔎 Reading on-screen text and checking dialogue locally…",
  missUnverifiedLocal: "I checked locally, but couldn't verify a movie title from the available evidence.",
  missUnidentified: "🤷 I couldn't identify this reliably.",
  uploaderCode: (code: string) => `The post gives uploader code ${code}, which belongs to that account's own catalog.`,
  missHint: "A movie title clue, another scene, or a line of dialogue may help.",
  tmdbUnverifiedLocal: "Gemini is unavailable. Ollama tried locally, but its suggestion couldn't be verified in TMDB.",
  tmdbNotFound: "🤷 I couldn't verify the suggested movie in TMDB.",
  tmdbHint: "Please send another scene or a line of dialogue.",
  /** The post calls the clip a premiere or a new film, but the AI models named an older one. */
  premiereTooNew: "🆕 This post presents the film as a new release. I can't recognize films that new yet, so I won't guess.",
  /** The caption names the film with a year (the first, if it gives several), but the AI models named a film from years away. */
  captionYearMismatch: (year: number) =>
    `📅 This post gives the film's year as ${year}, but the closest match I found came out in a different year. It's probably another film, so I won't guess.`,
  /** Ends every reply that found nothing. */
  noSearchUsed: "No search was used.",
  somethingWrong: "😞 Something went wrong on my end. Try again in a moment.",

  // Where an answer came from (format.ts). Each source line is followed by notVerified.
  confirmedForClip: "✅ Previously confirmed for this clip.",
  foundEarlier: "♻️ Found earlier for this link.",
  captionNamesTitle: "📎 The original post caption names this title.",
  webNamesTitle: "🌐 Web pages showing this image name this title.",
  subtitleMatch: "📖 Dialogue text matches locally indexed subtitles.",
  notVerified: "The scene has not been independently verified.",
  recognizedByModels: "🎞️ AI models recognized this title from the clip's frames.",
  foundOn: (hosts: string, line: string) => `Found on ${hosts}: “${line}”`,
  matchedLine: (quote: string) => `Matched line: “${quote}”`,
  originalPost: "Original post",
  episode: (name: string, year: number, season: number, episode: number) =>
    `Episode: <b>${name}</b> (${year}) · S${season}E${episode}\nSeries details below:`,

  // The movie card (format.ts)
  tentativeWarning: "⚠️ <b>Unverified local suggestion</b>\nGemini is unavailable; Ollama suggested this title. It may be incorrect.",
  bestGuess: "🤔 <i>My best guess — not certain:</i>",
  tvSeries: "TV series",
  votes: (count: number) => `${number(count, "en")} ${enPlural(count, "vote", "votes")}`,
  hoursMinutes: (hours: number, minutes: number) => `${hours}h ${minutes}m`,
  minutes: (minutes: number) => `${minutes}m`,
  trailer: "Trailer",
  alsoCouldBe: "Could also be:",

  // The vote buttons under each movie card (feedback.ts)
  voteRight: "👍 Right",
  voteWrong: "👎 Wrong",
  /** Short pop-ups (toasts) after a tap on a vote button. */
  voteThanksRight: "👍 Thanks for the feedback!",
  voteThanksWrong: "👎 Thanks for letting me know.",

  // Searches and Telegram Stars (pricing.ts, payments.ts)
  buy: "Choose a pack. A search is used only when I find the movie, and paid searches never expire.",
  packLabel: (credits: number, stars: number) => `${credits} ${enPlural(credits, "search", "searches")} · ${stars} ⭐`,
  paywall: (free: number) => `🎟 You've used your ${free} free ${enPlural(free, "search", "searches")}.\n\nBuy more with Telegram Stars. A search is used only when I find the movie, and paid searches never expire.`,
  footerFree: (left: number) => `🎁 Free searches left: ${left}`,
  footerCredits: (left: number) => `💳 Searches left: ${left}`,
  footerFreeUsedUp: (credits: number) => `🎁 Free searches used up · 💳 ${credits} paid ${enPlural(credits, "search", "searches")} left`,
  footerLastFree: "🎁 That was your last free search. Tap /buy for more.",
  packGone: "This pack is no longer on sale. Tap /buy to see the current packs.",
  invoiceTitle: (credits: number) => `${credits} movie ${enPlural(credits, "search", "searches")}`,
  invoiceDescription: "A search is used only when the bot finds the movie. Paid searches never expire.",
  invoiceLabel: (credits: number) => `${credits} ${enPlural(credits, "search", "searches")}`,
  offerChanged: "This offer has changed. Please tap /buy again.",
  paymentUnmatched: (receipt: string) => `I received your payment but couldn't match it to a pack. Please use /paysupport and quote this receipt: ${receipt}`,
  paymentReceived: (credits: number, total: number, receipt: string) =>
    `✅ Payment received: +${credits} ${enPlural(credits, "search", "searches")}. You now have ${total} paid ${enPlural(total, "search", "searches")}.\n\nReceipt: ${receipt}`,
  paymentDuplicate: "This payment was already added to your balance.",
  balance: (freeLeft: number, credits: number) =>
    `🎁 Free searches left: ${freeLeft}\n💳 Paid searches: ${credits}\n\nA search is used only when I find the movie. Tap /buy for more.`,
  balanceUnlimited: "You have unlimited searches as the bot owner.",
  userId: (id: number) => `Your user id: ${id}`,
  terms: (free: number) => [
    "📄 Terms",
    "",
    "• The bot is for adults: by using it, you confirm that you are 18 or older.",
    `• Everyone gets ${free} free ${enPlural(free, "search", "searches")}. After that, searches are sold in packs for Telegram Stars.`,
    "• A search is used only when the bot shows a movie or series card. If it can't identify the movie, nothing is used.",
    "• Answers come from public sources and AI models and can be wrong. Check the details before relying on them.",
    "• You can rate each answer with 👍 or 👎. A vote is stored with your user id, the answer and, if you sent a link, that link without tracking parameters. Votes are used only to measure and correct the bot's answers, and voting doesn't change your balance.",
    "• Paid searches never expire. For refunds or payment problems, use /paysupport.",
    "• Movie data and images come from TMDB: https://www.themoviedb.org. This bot uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
  ].join("\n"),
  paySupport: (contact: string) => `Payment problem? Contact ${contact} with your receipt (shown after payment) and the amount. Refunds are returned as Stars.`,
  paySupportOwner: "Payment problem? Contact the bot owner with your receipt (shown after payment) and the amount. Refunds are returned as Stars.",

  // Owner commands (payments.ts)
  ownerOnly: "This command is for the bot owner.",
  refundUsage: "Usage: /refund RECEIPT. No payment with that receipt was found.",
  refundDuplicate: "That payment was already refunded.",
  refunded: (stars: number, userId: number, removed: number, credits: number) =>
    `Refunded ${stars} ⭐ to user ${userId}. Removed ${removed} unused ${enPlural(removed, "search", "searches")} of the ${credits} bought.`,
  statsUsers: (users: number) => `👥 Users: ${users}`,
  statsSearches: (searches: number, found: number, percent: number) => `🔎 Searches: ${searches}, found ${found} (${percent}%)`,
  statsErrors: (errors: number) => `⚠️ Errors: ${errors}`,
  statsAnswers: (free: number, paid: number) => `🎁 Free answers: ${free} · 💳 Paid answers: ${paid}`,
  statsPayments: (payments: number, stars: number, refunds: number) => `⭐ Payments: ${payments} (${stars} Stars) · Refunds: ${refunds}`,
  statsVotes: (up: number, down: number, percent: number) => `🗳 Votes: 👍 ${up} · 👎 ${down} · ${percent}% right`,
  statsNoVotes: "🗳 Votes: none yet",
  /** One line per answer source, such as vision or caption: how many of its votes are 👍. */
  statsSourceVotes: (source: string, right: number, votes: number, percent: number) => `• ${source}: ${right} of ${votes} right (${percent}%)`,
  wrongNone: "👎 No answer to a link has been voted wrong yet.",
  wrongTitle: "👎 Answers to links voted wrong, newest first. To correct one, add its link with the right TMDB id to data/confirmed-matches.json; links corrected there are left out. Uploads have no link and count only in /stats.",
  wrongMore: (count: number) => `…and ${count} more.`,

  // Errors raised by media.ts (MediaError)
  mediaUnavailable: "Video processing is temporarily unavailable. Please send a screenshot for now.",
  clipFailed: "I couldn't process that clip. Use a public Instagram Reel or YouTube link, or upload a file up to 20 MB. Longer videos are analyzed using their first two minutes.",
  /** YouTube asked the server to sign in, and the server had no cookies or YouTube no longer accepts them. */
  youtubeBlocked: "YouTube is refusing downloads to my server right now. Please send the video as a file (up to 20 MB) or a screenshot instead.",
  telegramDownloadFailed: "I couldn't download that Telegram file. Please try again.",
  fileTooLarge: (megabytes: number) => `Please send a file smaller than ${megabytes} MB.`,
  notVideoLink: "Please send an Instagram Reel or YouTube video link.",
  noExcerpt: "I couldn't download a usable excerpt. Try a public link or upload a file up to 20 MB.",
  noDuration: "I couldn't read that video's duration. Please send another video or screenshot.",

  // Errors raised by identify.ts (IdentificationError)
  ollamaNotLocal: "OLLAMA_URL must point to your local computer.",
  ollamaCloudModel: "Use a downloaded local Ollama model, not a cloud model.",
  geminiKeyMissing: "Set GEMINI_API_KEY in .env to enable Gemini.",
  geminiQuota: "Gemini quota reached. Local evidence and source matching remain available in hybrid mode.",
  localUnavailable: "Local identification is unavailable. Start Ollama and pull the configured model, or configure Gemini.",
  recognitionUnavailable: "The recognition service is temporarily unavailable. Please try again shortly.",

  // The command menu (index.ts)
  menuStart: "How to use the bot",
  menuBalance: "Searches you have left",
  menuBuy: "Buy searches with Telegram Stars",
  menuTerms: "Terms of use",
  menuPaysupport: "Help with a payment",
  menuLanguage: "Change the language",
};

export type Messages = typeof en;

const uz: Messages = {
  welcome: free => `🎬 <b>Movie Shazam</b>

Menga skrinshot, qisqa video yoki ochiq Instagram Reels / YouTube havolasini yuboring — film yoki serialni aniqlashga harakat qilaman.

Kadrda inson yuzi, o‘ziga xos joy yoki ekrandagi yozuv bo‘lsa, eng yaxshi natija chiqadi. Ishonchim komil bo‘lmasa, taxmin qilib o‘tirmayman — buni ochiq aytaman.

🎁 Sizga ${free} ta bepul qidiruv beriladi, qidiruv esa faqat filmni topganimda sarflanadi. /balance — qancha qolgani, /buy — Telegram Stars evaziga yana sotib olish, /terms — qoidalar.

<i>Uzun videolar: birinchi ikki daqiqasini avtomatik tahlil qilaman. Yuklanadigan fayllar: 20 MB gacha. Yopiq yoki cheklangan havoladagi videoni fayl qilib yuklashingiz kerak bo‘lishi mumkin.</i>`,
  languageChosen: "✅ Endi o‘zbek tilida javob beraman.",
  sendMedia: "📸 Skrinshot, video yoki ochiq Instagram Reels / YouTube havolasini yuboring. Uzun videolarning birinchi ikki daqiqasi tahlil qilinadi.",
  imageTooLarge: "Iltimos, 10 MB gacha bo‘lgan rasm yuboring yoki uni foto sifatida jo‘nating.",
  videoTooLarge: "Iltimos, 20 MB gacha bo‘lgan fayl yuklang yoki ochiq Instagram / YouTube havolasini yuboring. Uzun videolarning birinchi ikki daqiqasi tahlil qilinadi.",
  busy: "⏳ Hozir boshqa so‘rovlarni bajaryapman. Birozdan so‘ng qayta urinib ko‘ring.",
  slowDown: seconds => `⏳ Biroz shoshmang — ${seconds} soniyadan keyin qayta urinib ko‘ring.`,
  lookingAtFrame: "🔍 Kadrni ko‘rib chiqyapman…",
  downloadingClip: "🎞️ Videoni yuklab olib, bir nechta kadrni tekshiryapman…",
  videoTrimmed: "✂️ Bu video ikki daqiqadan uzun. Birinchi ikki daqiqasini avtomatik tahlil qilyapman.",
  readingLocally: "🔎 Ekrandagi yozuvlarni o‘qib, dialoglarni mahalliy ravishda tekshiryapman…",
  missUnverifiedLocal: "Mahalliy ravishda tekshirdim, lekin mavjud dalillar asosida film nomini tasdiqlay olmadim.",
  missUnidentified: "🤷 Buni ishonchli aniqlay olmadim.",
  uploaderCode: code => `Postda ${code} kodi berilgan — u shu akkauntning o‘z katalogiga tegishli.`,
  missHint: "Film nomiga ishora, boshqa sahna yoki dialogdan bir jumla yordam berishi mumkin.",
  tmdbUnverifiedLocal: "Gemini ishlamayapti. Mahalliy Ollama modeli urinib ko‘rdi, lekin uning taklifini TMDB’da tasdiqlab bo‘lmadi.",
  tmdbNotFound: "🤷 Taklif qilingan filmni TMDB’da tasdiqlay olmadim.",
  tmdbHint: "Iltimos, boshqa sahna yoki dialogdan bir jumla yuboring.",
  premiereTooNew: "🆕 Bu postda film yangi chiqqan deb ko‘rsatilgan. Bunday yangi filmlarni hozircha aniqlay olmayman, shuning uchun taxmin qilib o‘tirmayman.",
  captionYearMismatch: year =>
    `📅 Bu postda film yili ${year} deb ko‘rsatilgan, men topgan eng yaqin film esa boshqa yilda chiqqan. Demak, bu boshqa film bo‘lsa kerak, shuning uchun taxmin qilib o‘tirmayman.`,
  noSearchUsed: "Qidiruv sarflanmadi.",
  somethingWrong: "😞 Menda xatolik yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.",

  confirmedForClip: "✅ Bu video uchun avval tasdiqlangan.",
  foundEarlier: "♻️ Bu havola bo‘yicha avval topilgan.",
  captionNamesTitle: "📎 Bu nom asl post matnida ko‘rsatilgan.",
  webNamesTitle: "🌐 Shu rasm joylashgan veb-sahifalarda bu nom ko‘rsatilgan.",
  subtitleMatch: "📖 Dialog matni botning mahalliy subtitrlar bazasidagi matnga mos keldi.",
  notVerified: "Sahna mustaqil ravishda tekshirilmagan.",
  recognizedByModels: "🎞️ Sun’iy intellekt modellari bu nomni videodagi kadrlar asosida aniqladi.",
  foundOn: (hosts, line) => `Topildi: ${hosts} — “${line}”`,
  matchedLine: quote => `Mos kelgan jumla: “${quote}”`,
  originalPost: "Asl post",
  episode: (name, year, season, episode) =>
    `Qism: <b>${name}</b> (${year}) · ${season}-mavsum, ${episode}-qism\nQuyida serial haqida ma’lumot:`,

  tentativeWarning: "⚠️ <b>Tekshirilmagan mahalliy taxmin</b>\nGemini ishlamayapti; bu nomni Ollama taklif qildi. U noto‘g‘ri bo‘lishi mumkin.",
  bestGuess: "🤔 <i>Taxminim shu, lekin aniq emas:</i>",
  tvSeries: "serial",
  votes: count => `${number(count, "uz")} ta ovoz`,
  hoursMinutes: (hours, minutes) => `${hours} soat ${minutes} daqiqa`,
  minutes: minutes => `${minutes} daqiqa`,
  trailer: "Treyler",
  alsoCouldBe: "Boshqa variantlar:",

  voteRight: "👍 To‘g‘ri",
  voteWrong: "👎 Noto‘g‘ri",
  voteThanksRight: "👍 Fikringiz uchun rahmat!",
  voteThanksWrong: "👎 Xabar berganingiz uchun rahmat.",

  buy: "To‘plamni tanlang. Qidiruv faqat filmni topganimda sarflanadi, pullik qidiruvlarning esa muddati tugamaydi.",
  packLabel: (credits, stars) => `${credits} ta qidiruv · ${stars} ⭐`,
  paywall: free => `🎟 Siz ${free} ta bepul qidiruvingizni ishlatib bo‘ldingiz.\n\nTelegram Stars evaziga yana sotib oling. Qidiruv faqat filmni topganimda sarflanadi, pullik qidiruvlarning esa muddati tugamaydi.`,
  footerFree: left => `🎁 Qolgan bepul qidiruvlar: ${left}`,
  footerCredits: left => `💳 Qolgan qidiruvlar: ${left}`,
  footerFreeUsedUp: credits => `🎁 Bepul qidiruvlar tugadi · 💳 Qolgan pullik qidiruvlar: ${credits}`,
  footerLastFree: "🎁 Bu oxirgi bepul qidiruvingiz edi. Yana sotib olish: /buy",
  packGone: "Bu to‘plam endi sotilmaydi. Hozirgi to‘plamlar: /buy",
  invoiceTitle: credits => `${credits} ta film qidiruvi`,
  invoiceDescription: "Qidiruv faqat bot filmni topganda sarflanadi. Pullik qidiruvlarning muddati tugamaydi.",
  invoiceLabel: credits => `${credits} ta qidiruv`,
  offerChanged: "Taklif o‘zgardi. Iltimos, /buy orqali qaytadan tanlang.",
  paymentUnmatched: receipt => `To‘lovingizni oldim, lekin uni biror to‘plamga moslay olmadim. Iltimos, /paysupport orqali murojaat qiling va ushbu chek raqamini yozing: ${receipt}`,
  paymentReceived: (credits, total, receipt) =>
    `✅ To‘lov qabul qilindi: +${credits} ta qidiruv. Endi sizda ${total} ta pullik qidiruv bor.\n\nChek: ${receipt}`,
  paymentDuplicate: "Bu to‘lov allaqachon balansingizga qo‘shilgan.",
  balance: (freeLeft, credits) =>
    `🎁 Qolgan bepul qidiruvlar: ${freeLeft}\n💳 Pullik qidiruvlar: ${credits}\n\nQidiruv faqat filmni topganimda sarflanadi. Yana sotib olish: /buy`,
  balanceUnlimited: "Bot egasi sifatida siz cheksiz qidira olasiz.",
  userId: id => `Foydalanuvchi ID raqamingiz: ${id}`,
  terms: free => [
    "📄 Shartlar",
    "",
    "• Bot kattalar uchun: undan foydalanib, 18 yoshga to‘lganingizni tasdiqlaysiz.",
    `• Har bir foydalanuvchiga ${free} ta bepul qidiruv beriladi. Undan keyin qidiruvlar Telegram Stars evaziga to‘plam holida sotiladi.`,
    "• Qidiruv faqat bot film yoki serial haqidagi ma’lumotni ko‘rsatganda sarflanadi. Bot filmni aniqlay olmasa, hech narsa sarflanmaydi.",
    "• Javoblar ochiq manbalar va sun’iy intellekt modellariga asoslanadi va xato bo‘lishi mumkin. Ularga tayanishdan oldin ma’lumotlarni tekshiring.",
    "• Har bir javobni 👍 yoki 👎 bilan baholashingiz mumkin. Ovoz foydalanuvchi ID raqamingiz, javob va, agar havola yuborgan bo‘lsangiz, kuzatuv parametrlarisiz o‘sha havola bilan birga saqlanadi. Ovozlar faqat bot javoblarining aniqligini o‘lchash va xatolarni tuzatish uchun ishlatiladi, ovoz berish esa balansingizga ta’sir qilmaydi.",
    "• Pullik qidiruvlarning muddati tugamaydi. Pulni qaytarish yoki to‘lov muammolari bo‘yicha: /paysupport",
    "• Film ma’lumotlari va rasmlari TMDB’dan olinadi: https://www.themoviedb.org. TMDB bu botni ma’qullamagan va tasdiqlamagan (This bot uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.)",
  ].join("\n"),
  paySupport: contact => `To‘lov bilan muammo bormi? ${contact} bilan bog‘laning va chek raqamini (to‘lovdan keyin ko‘rsatiladi) hamda summani yozing. Pul Stars ko‘rinishida qaytariladi.`,
  paySupportOwner: "To‘lov bilan muammo bormi? Bot egasi bilan bog‘laning va chek raqamini (to‘lovdan keyin ko‘rsatiladi) hamda summani yozing. Pul Stars ko‘rinishida qaytariladi.",

  ownerOnly: "Bu buyruq faqat bot egasi uchun.",
  refundUsage: "Foydalanish: /refund CHEK. Bunday chekli to‘lov topilmadi.",
  refundDuplicate: "Bu to‘lov allaqachon qaytarilgan.",
  refunded: (stars, userId, removed, credits) =>
    `Foydalanuvchiga (ID ${userId}) ${stars} ⭐ qaytarildi. Sotib olingan ${credits} ta qidiruvdan ishlatilmagan ${removed} tasi olib tashlandi.`,
  statsUsers: users => `👥 Foydalanuvchilar: ${users}`,
  statsSearches: (searches, found, percent) => `🔎 Qidiruvlar: ${searches}, topildi: ${found} (${percent}%)`,
  statsErrors: errors => `⚠️ Xatolar: ${errors}`,
  statsAnswers: (free, paid) => `🎁 Bepul javoblar: ${free} · 💳 Pullik javoblar: ${paid}`,
  statsPayments: (payments, stars, refunds) => `⭐ To‘lovlar: ${payments} (${stars} Stars) · Qaytarishlar: ${refunds}`,
  statsVotes: (up, down, percent) => `🗳 Ovozlar: 👍 ${up} · 👎 ${down} · ${percent}% to‘g‘ri`,
  statsNoVotes: "🗳 Ovozlar: hali yo‘q",
  statsSourceVotes: (source, right, votes, percent) => `• ${source}: ${votes} tadan ${right} tasi to‘g‘ri (${percent}%)`,
  wrongNone: "👎 Havolalarga berilgan javoblardan hali birortasi noto‘g‘ri deb belgilanmagan.",
  wrongTitle: "👎 Havolalarga berilgan va noto‘g‘ri deb belgilangan javoblar, eng yangilari birinchi. Javobni tuzatish uchun havolani to‘g‘ri TMDB ID bilan data/confirmed-matches.json fayliga qo‘shing; u yerda tuzatilgan havolalar ko‘rsatilmaydi. Yuklangan fayllarning havolasi yo‘q, ular faqat /stats da hisoblanadi.",
  wrongMore: count => `…va yana ${count} ta.`,

  mediaUnavailable: "Hozircha videolarni qayta ishlay olmayman. Iltimos, skrinshot yuboring.",
  clipFailed: "Bu videoni qayta ishlay olmadim. Ochiq Instagram Reels yoki YouTube havolasini yuboring yoki 20 MB gacha fayl yuklang. Uzun videolarning birinchi ikki daqiqasi tahlil qilinadi.",
  youtubeBlocked: "YouTube hozir serverimga videoni yuklab olishga ruxsat bermayapti. Iltimos, videoni fayl sifatida (20 MB gacha) yoki skrinshot yuboring.",
  telegramDownloadFailed: "Bu Telegram faylini yuklab ololmadim. Iltimos, qayta urinib ko‘ring.",
  fileTooLarge: megabytes => `Iltimos, ${megabytes} MB gacha bo‘lgan fayl yuboring.`,
  notVideoLink: "Iltimos, Instagram Reels yoki YouTube video havolasini yuboring.",
  noExcerpt: "Videodan yaroqli parchani yuklab ololmadim. Ochiq havolani sinab ko‘ring yoki 20 MB gacha fayl yuklang.",
  noDuration: "Video davomiyligini aniqlay olmadim. Iltimos, boshqa video yoki skrinshot yuboring.",

  ollamaNotLocal: "OLLAMA_URL o‘z kompyuteringizga yo‘naltirilgan bo‘lishi kerak.",
  ollamaCloudModel: "Bulutli modelni emas, yuklab olingan mahalliy Ollama modelini ishlating.",
  geminiKeyMissing: "Gemini’ni yoqish uchun .env fayliga GEMINI_API_KEY qiymatini yozing.",
  geminiQuota: "Gemini limiti tugadi. Gibrid rejimda mahalliy dalillar va manbalarni solishtirish ishlashda davom etadi.",
  localUnavailable: "Mahalliy aniqlash ishlamayapti. Ollama’ni ishga tushirib, sozlangan modelni yuklab oling yoki Gemini’ni sozlang.",
  recognitionUnavailable: "Aniqlash xizmati vaqtincha ishlamayapti. Birozdan so‘ng qayta urinib ko‘ring.",

  menuStart: "Botdan qanday foydalanish",
  menuBalance: "Qolgan qidiruvlar",
  menuBuy: "Telegram Stars evaziga qidiruv sotib olish",
  menuTerms: "Foydalanish shartlari",
  menuPaysupport: "To‘lov bo‘yicha yordam",
  menuLanguage: "Tilni o‘zgartirish",
};

const ru: Messages = {
  welcome: free => `🎬 <b>Movie Shazam</b>

Пришлите скриншот, короткое видео или ссылку на публичный Reels из Instagram или видео с YouTube, и я постараюсь определить фильм или сериал.

Лучше всего получается, когда в кадре есть лицо, узнаваемая обстановка или текст на экране. Если я не уверен, то так и скажу, а не стану гадать.

🎁 Вы получаете ${free} ${ruFreeSearches(free)}, и поиск списывается, только когда я нахожу фильм. /balance — сколько осталось, /buy — купить ещё за Telegram Stars, /terms — правила.

<i>Длинные видео: я автоматически анализирую первые две минуты. Файлы — до 20 МБ. Видео по закрытой ссылке или ссылке с ограничениями, возможно, придётся загрузить файлом.</i>`,
  languageChosen: "✅ Теперь я отвечаю по-русски.",
  sendMedia: "📸 Пришлите скриншот, видео или ссылку на публичный Reels из Instagram или видео с YouTube. У длинных видео анализируются первые две минуты.",
  imageTooLarge: "Пришлите изображение меньше 10 МБ или отправьте его как фото.",
  videoTooLarge: "Загрузите файл меньше 20 МБ или пришлите ссылку на публичное видео из Instagram или YouTube. У длинных видео анализируются первые две минуты.",
  busy: "⏳ Сейчас я обрабатываю другие запросы. Попробуйте ещё раз чуть позже.",
  slowDown: seconds => `⏳ Не так быстро — попробуйте снова через ${seconds} сек.`,
  lookingAtFrame: "🔍 Изучаю кадр…",
  downloadingClip: "🎞️ Скачиваю видео и проверяю несколько кадров…",
  videoTrimmed: "✂️ Это видео длиннее двух минут. Я автоматически анализирую первые две минуты.",
  readingLocally: "🔎 Читаю текст на экране и локально проверяю диалоги…",
  missUnverifiedLocal: "Я проверил локально, но по имеющимся данным не смог подтвердить название фильма.",
  missUnidentified: "🤷 Не получилось надёжно определить фильм.",
  uploaderCode: code => `В посте указан код ${code} — он относится к собственному каталогу этого аккаунта.`,
  missHint: "Может помочь подсказка о названии фильма, другая сцена или реплика из диалога.",
  tmdbUnverifiedLocal: "Gemini недоступен. Локальная модель Ollama попробовала, но её вариант не удалось подтвердить в TMDB.",
  tmdbNotFound: "🤷 Не удалось подтвердить предложенный фильм в TMDB.",
  tmdbHint: "Пришлите другую сцену или реплику из диалога.",
  premiereTooNew: "🆕 В этом посте фильм представлен как новинка. Совсем новые фильмы я пока не распознаю, поэтому гадать не стану.",
  captionYearMismatch: year =>
    `📅 В этом посте указан год фильма — ${year}, а самый похожий фильм, который я нашёл, вышел в другом году. Скорее всего, это другой фильм, поэтому гадать не стану.`,
  noSearchUsed: "Поиск не списан.",
  somethingWrong: "😞 У меня что-то пошло не так. Попробуйте ещё раз чуть позже.",

  confirmedForClip: "✅ Ранее подтверждено для этого видео.",
  foundEarlier: "♻️ Ранее найдено по этой ссылке.",
  captionNamesTitle: "📎 Это название указано в подписи к исходному посту.",
  webNamesTitle: "🌐 Это название указано на веб-страницах с этим изображением.",
  subtitleMatch: "📖 Текст диалога совпадает с субтитрами из локальной базы бота.",
  notVerified: "Сцена не проходила независимую проверку.",
  recognizedByModels: "🎞️ ИИ-модели распознали это название по кадрам из видео.",
  foundOn: (hosts, line) => `Найдено на ${hosts}: «${line}»`,
  matchedLine: quote => `Совпавшая реплика: «${quote}»`,
  originalPost: "Исходный пост",
  episode: (name, year, season, episode) =>
    `Эпизод: <b>${name}</b> (${year}) · сезон ${season}, серия ${episode}\nНиже — информация о сериале:`,

  tentativeWarning: "⚠️ <b>Непроверенное локальное предположение</b>\nGemini недоступен; это название предложила локальная модель Ollama. Оно может быть неверным.",
  bestGuess: "🤔 <i>Возможно, это он, но я не уверен:</i>",
  tvSeries: "сериал",
  votes: count => `${number(count, "ru")} ${ruPlural(count, "голос", "голоса", "голосов")}`,
  hoursMinutes: (hours, minutes) => `${hours} ч ${minutes} мин`,
  minutes: minutes => `${minutes} мин`,
  trailer: "Трейлер",
  alsoCouldBe: "Также возможно:",

  voteRight: "👍 Верно",
  voteWrong: "👎 Неверно",
  voteThanksRight: "👍 Спасибо за отзыв!",
  voteThanksWrong: "👎 Спасибо, что сообщили.",

  buy: "Выберите пакет. Поиск списывается, только когда я нахожу фильм, а платные поиски не сгорают.",
  packLabel: (credits, stars) => `${credits} ${ruSearches(credits)} · ${stars} ⭐`,
  paywall: free => `🎟 Вы израсходовали все бесплатные поиски (${free}).\n\nКупите ещё за Telegram Stars. Поиск списывается, только когда я нахожу фильм, а платные поиски не сгорают.`,
  footerFree: left => `🎁 Бесплатных поисков осталось: ${left}`,
  footerCredits: left => `💳 Поисков осталось: ${left}`,
  footerFreeUsedUp: credits => `🎁 Бесплатные поиски закончились · 💳 Платных поисков осталось: ${credits}`,
  footerLastFree: "🎁 Это был последний бесплатный поиск. Купить ещё: /buy",
  packGone: "Этот пакет больше не продаётся. Актуальные пакеты: /buy",
  invoiceTitle: credits => `${credits} ${ruSearches(credits)} фильмов`,
  invoiceDescription: "Поиск списывается, только когда бот находит фильм. Платные поиски не сгорают.",
  invoiceLabel: credits => `${credits} ${ruSearches(credits)}`,
  offerChanged: "Предложение изменилось. Пожалуйста, нажмите /buy ещё раз.",
  paymentUnmatched: receipt => `Я получил вашу оплату, но не смог сопоставить её с пакетом. Воспользуйтесь /paysupport и укажите номер чека: ${receipt}`,
  paymentReceived: (credits, total, receipt) =>
    `✅ Оплата получена: +${credits} ${ruSearches(credits)}. Теперь у вас платных поисков: ${total}.\n\nЧек: ${receipt}`,
  paymentDuplicate: "Эта оплата уже зачислена на ваш баланс.",
  balance: (freeLeft, credits) =>
    `🎁 Бесплатных поисков осталось: ${freeLeft}\n💳 Платных поисков: ${credits}\n\nПоиск списывается, только когда я нахожу фильм. Купить ещё: /buy`,
  balanceUnlimited: "Как владелец бота, вы можете искать без ограничений.",
  userId: id => `Ваш ID пользователя: ${id}`,
  terms: free => [
    "📄 Условия",
    "",
    "• Бот предназначен для взрослых: пользуясь им, вы подтверждаете, что вам исполнилось 18 лет.",
    `• Каждому пользователю даётся ${free} ${ruFreeSearches(free)}. Затем поиски продаются пакетами за Telegram Stars.`,
    "• Поиск списывается, только когда бот показывает карточку фильма или сериала. Если бот не смог определить фильм, ничего не списывается.",
    "• Ответы берутся из открытых источников и ИИ-моделей и могут быть ошибочными. Проверяйте информацию, прежде чем на неё полагаться.",
    "• Каждый ответ можно оценить кнопкой 👍 или 👎. Голос сохраняется вместе с вашим ID пользователя, ответом и, если вы прислали ссылку, этой ссылкой без параметров отслеживания. Голоса используются только для оценки и исправления ответов бота и не влияют на ваш баланс.",
    "• Платные поиски не сгорают. По вопросам возврата и проблемам с оплатой: /paysupport",
    "• Данные и изображения фильмов предоставлены TMDB: https://www.themoviedb.org. TMDB не одобрял и не сертифицировал этот бот (This bot uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.)",
  ].join("\n"),
  paySupport: contact => `Проблема с оплатой? Напишите ${contact}, укажите номер чека (он показывается после оплаты) и сумму. Возврат производится в Stars.`,
  paySupportOwner: "Проблема с оплатой? Напишите владельцу бота, укажите номер чека (он показывается после оплаты) и сумму. Возврат производится в Stars.",

  ownerOnly: "Эта команда только для владельца бота.",
  refundUsage: "Использование: /refund ЧЕК. Оплата с таким чеком не найдена.",
  refundDuplicate: "Эта оплата уже возвращена.",
  refunded: (stars, userId, removed, credits) =>
    `Пользователю ${userId} возвращено ${stars} ⭐. Списано неиспользованных поисков: ${removed} из ${credits}.`,
  statsUsers: users => `👥 Пользователи: ${users}`,
  statsSearches: (searches, found, percent) => `🔎 Поиски: ${searches}, найдено ${found} (${percent}%)`,
  statsErrors: errors => `⚠️ Ошибки: ${errors}`,
  statsAnswers: (free, paid) => `🎁 Бесплатные ответы: ${free} · 💳 Платные ответы: ${paid}`,
  statsPayments: (payments, stars, refunds) => `⭐ Оплаты: ${payments} (${stars} Stars) · Возвраты: ${refunds}`,
  statsVotes: (up, down, percent) => `🗳 Голоса: 👍 ${up} · 👎 ${down} · верно ${percent}%`,
  statsNoVotes: "🗳 Голоса: пока нет",
  statsSourceVotes: (source, right, votes, percent) => `• ${source}: верно ${right} из ${votes} (${percent}%)`,
  wrongNone: "👎 Пока ни один ответ по ссылке не отмечен как неверный.",
  wrongTitle: "👎 Ответы по ссылкам, отмеченные как неверные, сначала новые. Чтобы исправить ответ, добавьте ссылку с правильным TMDB ID в data/confirmed-matches.json; исправленные там ссылки не показываются. У загруженных файлов ссылки нет, они учитываются только в /stats.",
  wrongMore: count => `…и ещё ${count}.`,

  mediaUnavailable: "Обработка видео временно недоступна. Пока пришлите, пожалуйста, скриншот.",
  clipFailed: "Не удалось обработать это видео. Пришлите ссылку на публичный Reels из Instagram или видео с YouTube либо загрузите файл до 20 МБ. У длинных видео анализируются первые две минуты.",
  youtubeBlocked: "YouTube сейчас не даёт моему серверу скачать видео. Пришлите, пожалуйста, видео файлом (до 20 МБ) или скриншот.",
  telegramDownloadFailed: "Не удалось скачать этот файл из Telegram. Попробуйте ещё раз.",
  fileTooLarge: megabytes => `Пришлите файл меньше ${megabytes} МБ.`,
  notVideoLink: "Пришлите ссылку на Reels из Instagram или видео с YouTube.",
  noExcerpt: "Не удалось скачать пригодный фрагмент. Попробуйте публичную ссылку или загрузите файл до 20 МБ.",
  noDuration: "Не удалось определить длительность видео. Пришлите другое видео или скриншот.",

  ollamaNotLocal: "OLLAMA_URL должен указывать на ваш собственный компьютер.",
  ollamaCloudModel: "Используйте скачанную локальную модель Ollama, а не облачную.",
  geminiKeyMissing: "Чтобы включить Gemini, укажите GEMINI_API_KEY в .env.",
  geminiQuota: "Квота Gemini исчерпана. В гибридном режиме остаются доступными локальные данные и сверка с источниками.",
  localUnavailable: "Локальное распознавание недоступно. Запустите Ollama и скачайте модель, указанную в настройках, или настройте Gemini.",
  recognitionUnavailable: "Сервис распознавания временно недоступен. Попробуйте ещё раз чуть позже.",

  menuStart: "Как пользоваться ботом",
  menuBalance: "Сколько поисков осталось",
  menuBuy: "Купить поиски за Telegram Stars",
  menuTerms: "Условия использования",
  menuPaysupport: "Помощь с оплатой",
  menuLanguage: "Сменить язык",
};

export const messages: Record<Language, Messages> = { uz, ru, en };

/** The bot's command menu. Telegram shows each user the one for their app's language. */
export function commandMenu(language: Language): Array<{ command: string; description: string }> {
  const t = messages[language];
  return [
    { command: "start", description: t.menuStart },
    { command: "balance", description: t.menuBalance },
    { command: "buy", description: t.menuBuy },
    { command: "terms", description: t.menuTerms },
    { command: "paysupport", description: t.menuPaysupport },
    { command: "language", description: t.menuLanguage },
  ];
}

/**
 * TMDB's genre names by genre id, movie and TV. TMDB has few Uzbek ones, so both tables live
 * here; an id missing from them keeps TMDB's English name.
 */
export const GENRE_NAMES: Record<Exclude<Language, "en">, Readonly<Record<number, string>>> = {
  uz: {
    28: "jangari", 12: "sarguzasht", 16: "multfilm", 35: "komediya", 80: "kriminal", 99: "hujjatli",
    18: "drama", 10751: "oilaviy", 14: "fentezi", 36: "tarixiy", 27: "qo‘rqinchli", 10402: "musiqiy",
    9648: "detektiv", 10749: "melodrama", 878: "ilmiy fantastika", 10770: "telefilm", 53: "triller",
    10752: "harbiy", 37: "vestern", 10759: "jangari va sarguzasht", 10762: "bolalar uchun",
    10763: "yangiliklar", 10764: "realiti-shou", 10765: "fantastika va fentezi", 10766: "sovun operasi",
    10767: "tok-shou", 10768: "urush va siyosat",
  },
  ru: {
    28: "боевик", 12: "приключения", 16: "мультфильм", 35: "комедия", 80: "криминал", 99: "документальный",
    18: "драма", 10751: "семейный", 14: "фэнтези", 36: "история", 27: "ужасы", 10402: "музыка",
    9648: "детектив", 10749: "мелодрама", 878: "фантастика", 10770: "телефильм", 53: "триллер",
    10752: "военный", 37: "вестерн", 10759: "боевик и приключения", 10762: "детский",
    10763: "новости", 10764: "реалити-шоу", 10765: "фантастика и фэнтези", 10766: "мыльная опера",
    10767: "ток-шоу", 10768: "война и политика",
  },
};

export function genreName(genre: { id: number; name: string }, language: Language): string {
  return language === "en" ? genre.name : GENRE_NAMES[language][genre.id] ?? genre.name;
}

/** TMDB names countries in English only; other languages use the runtime's Unicode (ICU) names. */
export function countryName(country: { iso_3166_1: string; name: string }, language: Language): string {
  if (language === "en") return country.name;
  try {
    const name = new Intl.DisplayNames([LOCALES[language]], { type: "region", fallback: "none" }).of(country.iso_3166_1) || country.name;
    // ICU writes some Uzbek names with ʻ (Oʻzbekiston) and others with ‘; the bot's Uzbek text uses ‘ throughout.
    return language === "uz" ? name.replace(/ʻ/g, "‘") : name;
  } catch {
    return country.name; // Not a region code Intl accepts.
  }
}

/** Text picked before the reader is known, such as an error raised deep in a service. */
export type LocalizedText = (language: Language) => string;

export function localized(pick: (t: Messages) => string): LocalizedText {
  return language => pick(messages[language]);
}

/** An error meant for the user: the bot shows `text` in their language, and `message` is English, for logs. */
export class LocalizedError extends Error {
  constructor(readonly text: LocalizedText) {
    super(text("en"));
  }
}
