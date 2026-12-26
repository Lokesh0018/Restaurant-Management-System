# Euphoria menu replacement

The catalog in `database/euphoria-menu.json` is transcribed from **Euphoria Fine Dine - Plain Menu List.pdf**, supplied 26 December 2026. It replaces the previous price-list PDF and all old active menu items.

There are **144 unique orderable items in 13 categories**. Each separately priced soup, bread, portion and rice variant is a separate item. Koyeeta Chicken appears twice in the source PDF; it is listed once under specials, at ₹319. Lemon Soda and Sweet Lemon Soda are separate ₹89 items.

The application imports this catalog automatically on the first successful server start after this change. Import is transactional: it archives every old active menu item, restores matching item IDs with the new prices, creates missing items and installs all 144 images. Old orders and bills keep their references. Empty old categories are already excluded from the public menu. Later server starts preserve staff edits rather than repeatedly replacing the menu.

To import explicitly, run `npm run import:euphoria`. To intentionally reapply the complete catalog after staff edits, run `npm run import:euphoria -- --force`. A MySQL connection configured in `.env` is required. Restart a running server after a command-line import so connected customer screens reload the catalog.

Images in `database/euphoria-photos/` are AI-generated illustrative dish images exported as **3840 × 2160 WebP (16:9)**. They were cropped from generated contact sheets and upscaled with Lanczos; they do not contain native 4K detail. Their provenance and individual file sizes are recorded in `manifest.json`. Each image fits the existing 1.5 MB database limit. The customer menu retains the 16:9 photo shape.

`database/euphoria-image-order.json` records source-cell assignments independently of menu order. The optional development script `node server/src/build-euphoria-photos.js` reconstructs final WebP assets from the ignored source contact sheets using ffmpeg and ffprobe. Final assets are included with the project; source sheets are temporary.
