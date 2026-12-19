# Sticker Canvas

An infinite canvas for branching image variants. Drop in a reference image (or start from a prompt), select one or more images, describe a change in the composer, and the results land next to their sources with lines showing what came from what.

Four providers sit behind the one composer:

| Provider | Needs | Notes |
|---|---|---|
| OpenAI | `OPENAI_API_KEY` | GPT Image models via the Images API |
| Gemini API | `GEMINI_API_KEY` | Google's image models with an AI Studio key. The key's project must be on a paid tier: the free tier gives image models no allowance |
| Vertex AI | `GOOGLE_CLOUD_PROJECT` | The same Google models on Vertex. Uses gcloud application-default credentials locally, or `GOOGLE_SERVICE_ACCOUNT_JSON` on a host. Limited to about one image a minute per model on a small project, so requests are sent one at a time and retried patiently |
| OpenRouter | `OPENROUTER_API_KEY` | Model list is fetched live from OpenRouter. Serves Google's image models too, with none of Vertex's per-project throttling |

## Run it

```bash
cp .env.example .env.local   # fill in the keys you have
pnpm install
pnpm dev
```

A provider with no key still shows in the model picker, greyed out with the variable it needs.

## Using the canvas

- **Add images:** drop them on the canvas, paste, or use the paperclip.
- **Branch:** select an image and send a prompt. Variants appear to its right.
- **Combine:** shift-click up to eight images. They are numbered in the order you picked them, so a prompt can say "put the person from image 1 into the scene from image 2". **Lock** the reference row to keep them while you click around; a selected image then offers Add as reference. The paperclip adds to the references.
- **Start from nothing:** deselect everything and send a prompt.
- **Fan out** turns a direction such as “as different movie genres” into separate prompts for up to 16 variants, each with a short name. The purple cards show the direction, written prompts and models; select one to read everything in the side panel. Increase **Rounds** to branch again from each result, and give a later round its own direction if you want it to explore something different. Five variants over two rounds make 5 images, then 25 more. Later rounds need an image model that accepts references. Runs are capped at 64 images, and more than 20 requires a second click.
- **Review prompts** pauses a fan-out after the first round of prompts is written. Edit, remove or add prompts in the side panel, then Draw. Nothing is generated until you do.
- **Stop** cancels pending work and keeps completed images. Requests already sent may still be billed. Deleting a plan cancels its pending branches. Use **Show results** to frame the run or **Retry failed** to continue failed branches.
- **Saving** happens in this browser. If another tab saves a newer board, reload to see its changes. A failed save can be retried without generating images again.
- **On a selected image:** view it full size (or double-click), download, reuse its prompt, generate another, or delete (Backspace also deletes). In the viewer, the arrow keys move between sibling variants and up or down the tree.
- **Undo:** Cmd/Ctrl-Z undoes deleting, moving and Tidy; Shift-Cmd/Ctrl-Z redoes. History lasts until you reload.
- **Tidy:** the Tidy button (top right) rearranges the whole board into neat trees, each image beside what it came from.
- **See prompts:** the Prompts button (top right) overlays every generated image with the prompt and model that made it. With it off, only the selected image shows its prompt.
- **Navigate:** drag the background to move around (left or middle mouse button). A mouse wheel zooms at the cursor; on a trackpad, two-finger scroll pans and pinch zooms. Shift-drag draws a selection box.
- **Map:** the small map in the bottom-left corner shows every image (grey) and plan card (violet); drag inside it to move the view.
- **Costs:** each image shows what it cost beside its model name, runs show a running total, and the Generate button shows an estimate from what that model has cost recently. A figure with no mark is the provider's own charge (OpenRouter); a leading "≈" means it was computed from reported tokens at list price (OpenAI, Google); "—" means unknown.
- **Settings** (the gear): switch providers on or off, choose how scrolling behaves (auto-detect, mouse or trackpad), show or hide the FPS counter, hints and map, see spend by day and provider with a CSV export, and clear the board.

## How it is put together

- `src/app/api/generate/route.ts` takes one prompt plus reference images and returns one image. The client sends one request per variant so they run in parallel and each stays under hosted request-size limits.
- `src/lib/providers/` holds one small adapter per provider.
- `src/lib/pricing.ts` is the only place prices live: it turns the usage each provider reports into a cost on the server. `src/lib/ledger.ts` records every charge in the browser, separately from the board, so deleting images never changes what was spent.
- `src/lib/expand.ts` and `src/app/api/expand/route.ts` write the fan-out prompts, using OpenAI when it is configured and Vertex AI otherwise. Override the models with `OPENAI_TEXT_MODEL` and `VERTEX_TEXT_MODEL`.
- `src/lib/store.ts` is the board state (nodes, lineage edges, composer settings). The board and its images are saved in the browser's IndexedDB; nothing is stored on the server.
- `src/lib/actions.ts` runs generations and handles uploads. `src/lib/layout.ts` places nodes and arranges trees.
- `src/lib/blobs.ts` and `src/lib/persistence.ts` store images. The canvas shows small thumbnails; the viewer, downloads and references use the originals.

## Before deploying

Set `CANVAS_PASSWORD`. Without it, anyone with the URL can spend your provider credits. Boards live in each visitor's browser, so there is no shared or synced state yet.
