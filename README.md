# donuts-club

Сайт DONUTS CLUB (Vite, `web/`), Firebase Functions (`functions/`), планувальник контенту (`planner/`), iOS-застосунок «Donuts Post» (`ios/`), застосунок проектора (`projector/`).

- QR-меню із замовленням у Poster і адмінка — [docs/qr-menu-setup.md](docs/qr-menu-setup.md)
- Картки Apple/Google Wallet — [docs/wallet-setup.md](docs/wallet-setup.md)
- Проектор: /staff, пульт /pult, збірка й встановлення — [docs/projector-setup.md](docs/projector-setup.md)
- Соцмережі й автопостинг — [docs/social-setup.md](docs/social-setup.md), [docs/autopost-setup.md](docs/autopost-setup.md)

```bash
npm ci
npm run dev            # сайт
npm run dev:menu -w web  # QR-меню й адмінка з фейковим Poster
npm run check          # лінт, типи, тести
```
