/** Errors the callable layer turns into HttpsError with a Ukrainian message for the UI. */
export class UserError extends Error {
  constructor(
    readonly code: "invalid-argument" | "failed-precondition" | "resource-exhausted" | "unavailable" | "not-found" | "permission-denied",
    message: string,
  ) {
    super(message);
    this.name = "UserError";
  }
}

export const MSG = {
  unsupportedPhone: "Підтримуються лише українські номери телефону.",
  tooManyRequests: "Забагато запитів. Спробуйте за хвилину.",
  posterDown: "Сервіс бонусів тимчасово недоступний. Спробуйте пізніше.",
  badName: "Вкажіть ім'я (від 2 до 50 літер).",
  badBirthday: "Перевірте дату народження.",
  badRating: "Оцініть, будь ласка, обидва пункти — від 1 до 5 зірок.",
  badComment: "Коментар задовгий — до 1000 символів.",
  badWish: "Побажання до меню задовге — до 500 символів.",
  badPin: "Невірний PIN.",
  staffLocked: "Забагато невдалих спроб. Спробуйте через 15 хвилин.",
  badAction: "Невідома дія.",
  noReview: "Відгук не знайдено — оновіть список.",
  notMember: "Спершу приєднайтеся до клубу — тоді картку можна додати в гаманець.",
  walletOff: "Додавання в гаманець ще налаштовується. Спробуйте трохи пізніше.",
  gameOff: "Бонуси за гру зараз не нараховуються.",
  badTicket: "Цю гру не знайдено — почніть нову.",
  badMode: "Невідомий режим проектора.",
  badAccess: "Невідомий режим доступу.",
  remoteTvOnly: "Зараз доступні лише телеканали — пошук вимкнено.",
  badRemote: "Невідома кнопка пульта.",
  badRemoteText: "Текст для пошуку — від 1 до 100 символів.",
  remoteNotKino: "Пульт працює, коли на проекторі увімкнене ТБ. Попросіть баристу.",
  remoteBusy: "Пультом зараз користуються двоє гостей. Він звільниться через 5 хвилин без натискань — або попросіть баристу.",
  remoteOffline: "Проектор зараз не на зв’язку. Спробуйте за хвилину.",
} as const;
