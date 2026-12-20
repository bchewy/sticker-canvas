# Sticker Canvas

[Open the canvas](https://canvas.bchewy.com) · [Run locally](#run-locally) · [MIT license](LICENSE)

Make image variations on an infinite canvas. Start with a prompt or a photo, combine up to eight references, and follow the connections from each source to its results. Tidy keeps related sets together as your board grows.

![An example board with two reference images, a silver sculpture and four variations connected by arrows](docs/canvas.png)

## Try it

1. Open [canvas.bchewy.com](https://canvas.bchewy.com). Drop or paste images to start a board. You can arrange, copy and download them without an account or a key.
2. Choose **Add API key** in the composer. Pick [OpenAI](https://platform.openai.com/api-keys), [Gemini](https://aistudio.google.com/apikey) or [OpenRouter](https://openrouter.ai/settings/keys). Use a restricted key with a spending limit where available.
3. Select your references and type `@` to mention each one. Choose a model, write a prompt and press Enter. **Fan out** asks a text model on the same provider to write a different prompt for each variant.

Your provider bills you for generation, including fan-out prompts. Checking a key makes a read-only request. **Settings → API keys** lets you disable a provider, replace its key or remove it.

## Privacy

- The public app sends a key directly from your browser to its provider over HTTPS. Prompts and references go to that provider when you generate. OpenRouter routes requests to its model partners. Each provider’s terms, retention policy and pricing apply.
- Keys use the tab’s `sessionStorage`, with an in-memory fallback when storage is unavailable. Scripts running on the same origin can access this storage. A browser may restore it with a session. Remove keys in Settings on shared devices and revoke exposed keys at the provider.
- Images, board layout and cost records stay in this browser on this site. A board on localhost stays separate from a board on the hosted site. Download important files before clearing site data. Undo history ends on reload.
- The application server supplies the model catalog and fetches the public OpenRouter model list. Public deployments disable server generation and hold no provider keys. No third-party script is required.

## Run locally

Use Node.js 22.18 or newer and pnpm 9.15.0.

```sh
git clone https://github.com/bchewy/sticker-canvas.git
cd sticker-canvas
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). A clean checkout starts in bring-your-own-key mode. No environment file is required. The first build downloads Geist through Next.js.

## Deploy

For a public instance, deploy as a Next.js app with `CANVAS_MODE=public`. Leave all server credentials and `CANVAS_PASSWORD` unset. A production build without a password also defaults to browser keys. Run `pnpm build` and `pnpm start` on a Node host, or import the project into Vercel. Use HTTPS. The optional [Cloudflare Worker](deploy/canvas) routes the hosted demo to its production origin. Your deployment can use a domain configured directly with your host.

### Private installations

Copy [the example environment](.env.example) to `.env.local` for local development. In production, set secrets with your hosting provider. Leave `CANVAS_MODE` unset, set a strong `CANVAS_PASSWORD` and configure at least one provider. **Anyone with that password can spend your server credits.** In development, local provider keys work without a password. Keep that development server on a trusted network.

| Provider | Server configuration |
| --- | --- |
| OpenAI | `OPENAI_API_KEY` |
| Gemini API | `GEMINI_API_KEY` from a project with image generation access |
| OpenRouter | `OPENROUTER_API_KEY` |
| Vertex AI | `GOOGLE_CLOUD_PROJECT`, optional `GOOGLE_CLOUD_LOCATION` and application-default credentials or `GOOGLE_SERVICE_ACCOUNT_JSON` |

Private installations send requests to the application server, which calls the configured provider. Fan-out uses OpenAI or Vertex AI. Override the writer with `OPENAI_TEXT_MODEL` or `VERTEX_TEXT_MODEL`. Keep server keys out of `NEXT_PUBLIC_*` variables and version control.

## Tests

```sh
pnpm test
pnpm lint
pnpm exec playwright install --only-shell chromium
pnpm test:browser
```

The browser suite builds the production bundle, uses an isolated board and intercepts provider requests. It exercises key handling, direct requests, multi-reference generation, fan-out, zoom and reloads without spending credits. Use `pnpm test:zoom` for the zoom tests alone.

## Using the canvas

- **Add images** by clicking the monochrome prints on an empty board or using the paperclip. Drop or paste images into the composer to append them to your references. Drop or paste on the canvas to select the new images instead.
- **Copy and paste** with ⌘C and ⌘V on Mac or Ctrl+C and Ctrl+V elsewhere. Copy a selection or the image in the full-size viewer. Return to the board to paste. Copies in the same tab keep their prompts and relative positions. Other apps get a full-resolution PNG for one image or a single transparent PNG for a group.
- **Compose** a prompt and press Enter to send. Shift-Enter adds a line. Click the model name to search by model or provider. Use the arrow keys and Enter to choose a result.
- **Generation options** open from the image count next to the model. Choose **One prompt** or **Fan out**, set variants and aspect ratio, and choose quality and transparency on supported models. A silver dot marks custom settings. Escape closes the panel.
- **Branch from an image** by selecting it and sending a prompt. Variants appear to its right.
- **Combine up to eight images** with **+** in the composer or Shift-click on the board. Use **Lock** to keep your references while you select other images. Text-only models ask you to switch models or clear the images before sending.
- **Mention a reference** by clicking its thumbnail at any point in your prompt, or type `@` to pick an attachment or another canvas image. Use the arrow keys and Enter or Tab to choose. For example, type “Edit ”, select `@1`, type “with the lighting from ” and select `@2`. Even files with the same name get distinct previews and numbers.
- **Edit references** with the × on a thumbnail to remove that attachment and its mentions. Other mentions update their numbers automatically. Deleting an inline mention leaves its attachment in place. If the board selection changes, a missing mention blocks sending until you reattach the original image or delete the mention.
- **Start from nothing** by deselecting everything and sending a prompt.
- **Fan out** turns a direction such as “as different movie genres” into separate prompts for up to 16 variants, each with a short name. Select a plan card to read the direction, prompts and models in the side panel. Increase **Rounds** to branch again from each result. Each new branch uses its previous result as image 1 and keeps images 2–8 in their original order. You can give a later round its own direction. Five variants over two rounds make 5 images, then 25 more. Later rounds need an image model that accepts references. Runs are capped at 64 images, and more than 20 requires a second click.
- **Review prompts** pauses a fan-out after the first round of prompts is written. Edit, remove or add prompts in the side panel, then Draw. Nothing is generated until you do.
- **Stop** cancels pending work and keeps completed images. Requests already sent may still be billed. Deleting a plan cancels its pending branches. Use **Show results** to frame the run or **Retry failed** to continue failed branches.
- **Saving** happens in this browser. If another tab saves a newer board, reload to see its changes. A failed save can be retried without generating images again.
- **Select an image** to view it full size (or double-click), download, reuse its prompt, generate another, or delete (Backspace also deletes). Choose **Transparent** here or in the viewer to have OpenAI redraw the subject on a transparent background beside the original. In the viewer, the arrow keys move between sibling variants and up or down the tree.
- **Undo** a paste, deletion, move or Tidy with Cmd/Ctrl-Z. Shift-Cmd/Ctrl-Z redoes it. History lasts until you reload.
- **Tidy** keeps the sets behind your numbered references together, even while you’re writing a prompt. When you combine images from different sets, each source grid stays intact and the shared results get their own space to the right. Fine outlines separate the grids. Tidy fits the board above the composer and Undo restores the previous arrangement in one step.
- **Follow a connection** from a source to its results. Silver pulses travel toward the arrowheads. Hover over one image to trace its branch, or select multiple references to highlight the results they made together. Still ASCII, dots and reduced motion keep the arrows visible without the pulses.
- **See prompts** by double-clicking a generated image at any zoom. The viewer shows the full prompt and any note from the model. At 35% zoom or higher, select an image for a preview or turn on **Prompts** to see all of them. In a tidied grid, previews stay inside their images. **One prompt** saves the same text on each variant. **Fan out** also adds a plan card with the individual prompts.
- **Navigate** by dragging the background with the left or middle mouse button. A mouse wheel zooms at the cursor. On a trackpad, two-finger scroll pans and pinch zooms. Shift-drag draws a selection box. Above 200% zoom, visible images switch to full resolution when you stop moving.
- **Map** appears on wider windows once the board contains images or plans. Drag inside it to move the view. Open **Controls** for navigation shortcuts.
- **Canvas background** in Settings lets you choose animated ASCII, still ASCII or just the dot grid. The letters bend around the pointer. Click or tap empty space to send out a silver ripple. Newly loaded images also send a ripple through the background. The animation follows the browser’s refresh rate, dims around artwork, pauses while the viewer is open or the tab is hidden, and respects reduced motion.
- **FPS counter** measures browser animation frames. If it stays at 30 FPS even on an empty board, check Energy Saver in Brave’s System settings or Chrome’s Performance settings. It can limit every tab to 30 FPS on battery.
- **Costs** appear beside the model and in the run summary. Before you send, the composer estimates cost from recent calls when available. A figure with no mark is the provider's own charge (OpenRouter). In recorded costs, “≈” means the amount was computed from reported tokens at list price (OpenAI, Google) and “—” means unknown.
- **Settings** lets you switch providers on or off, choose how scrolling behaves (auto-detect, mouse or trackpad), show or hide the FPS counter, hints and map, see spend by day and provider with a CSV export, and clear the board.

## Code map

- [Canvas](src/components/canvas.tsx) builds the board with React Flow. [Layout](src/lib/arrange.ts) groups related images. [Connections](src/lib/lineage.ts) trace the paths between them.
- [API keys](src/lib/api-keys.ts) manages tab-scoped credentials. [Direct requests](src/lib/direct.ts) handles browser generation. [Server routes](src/app/api) serve model discovery and private installations.
- [Prompt editing](src/lib/prompt-editor.ts) keeps inline mentions tied to image IDs. [Variants](src/lib/variants.ts) builds and validates fan-out prompts.
- [Persistence](src/lib/persistence.ts) and [image storage](src/lib/blobs.ts) save boards and media in IndexedDB. [Pricing](src/lib/pricing.ts) and [the ledger](src/lib/ledger.ts) track usage.

## License

[MIT](LICENSE) © 2026 Brian Chew. Keep the copyright and license notice with copies or substantial portions of the software. See [third-party notices](public/licenses.txt) for provider marks, fonts and libraries. Provider names and logos belong to their respective owners.
