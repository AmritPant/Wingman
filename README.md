# Wingman

A Chrome side panel that reads the open WhatsApp Web conversation when you click the toolbar icon. It offers two editable replies and one idea for what to mention next. You choose what to copy and send.

## Try it locally

1. Install Node.js 22 or newer and npm. Clone the repository, then run these commands from its root.

   ```sh
   npm ci
   npm run build
   ```

2. Open `chrome://extensions` in desktop Chrome 120 or newer. Enable **Developer mode**, click **Load unpacked**, and select the generated **dist** folder. Pin Wingman in the extensions menu.
3. Click Wingman on a new tab and select **Try an example chat**. This fictional example uses prewritten replies and works offline.
4. To get live suggestions, open the gear menu and enter a [Sarvam API key](https://indus.sarvam.ai/key-management) or use **Import .env** with a local file containing `SARVAM_API_KEY=your_key`. Click **Save settings**. Leave **Suggest on toolbar click** enabled for one-click requests. Turn it off to review each excerpt first.
5. Open a conversation in [WhatsApp Web](https://web.whatsapp.com/), scroll to its latest messages and click Wingman. Change tone or try again for another pair of drafts. Edit a draft in place, copy it, then paste it into WhatsApp yourself.

The extension runs entirely in Chrome and calls Sarvam directly using your own key. There is no server to deploy. The optional file picker reads a literal key locally and ignores other variables. Keep this file outside the extension folder. After editing the code, rebuild and click the extension’s reload button in Chrome.

## What gets shared

- **On click** Wingman reads loaded text in the current conversation. It keeps up to 12 recent messages and 2,000 characters from today and the two previous local calendar days. It does not scroll, fetch older history, read the conversation list or watch for incoming messages to generate automatic replies.
- **Before a request** you can expand the excerpt, correct speakers and remove details. Recognized groups, uncertain speakers, ambiguous dates, skipped timestamps, delayed loading and truncated messages prompt review even when one-click mode is on. Other participants in a group are all labeled “Them”.
- **During a request** Wingman sends the message bodies, speaker labels and tone to [Sarvam Token Factory](https://docs.sarvam.ai/api/token-factory/chat-completions) over HTTPS. It omits contact headers, message IDs and timestamps. Names, numbers and other personal details within the text itself can still be shared. Use review mode for sensitive conversations. Each generation can consume API credits.
- **After a request** the panel holds the excerpt and suggestions in memory. Switching away from a captured chat clears it and cancels pending work. Canceling cannot retract a request already received by Sarvam. Pasted messages are independent of the active tab. Clear them with the × button or close the panel. Copying a draft puts it on your system clipboard.
- **Key storage** defaults to Chrome session memory. The optional **Remember on this device** setting saves the key unencrypted in the extension’s local storage. Use **Forget key** to remove it. Never commit a key, put it in the extension bundle or distribute a shared key.

## How it works

| File | Responsibility |
| --- | --- |
| [Manifest](static/manifest.json) and [worker](src/worker.ts) | Manifest V3, [temporary tab access](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) and the [Chrome side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel). A toolbar click is consumed once. |
| [Reader](src/reader.ts) and [context](src/context.ts) | Extract speaker-labeled text, handle dates and limit the excerpt. A temporary connection checks for a changed conversation while the panel displays it. |
| [Sarvam client](src/sarvam.ts) | Send a structured request to `/v2/chat/completions` with [sarvam-105b-conversations](https://docs.sarvam.ai/api/token-factory/models/sarvam-105b). Validate the two drafts and follow-up before rendering. |
| [Panel](src/panel.ts), [view](src/view.ts) and [settings](src/settings.ts) | Review, tone selection, cancellation, safe plain-text display, copy and key management. |

WhatsApp Web only renders part of a conversation. If the toolbar reports **No recent text**, click **Read current chat** to preview up to 12 loaded messages, including older or undated text. This stays local until you choose **Suggest replies**. If only media is loaded, scroll to some text or use **Paste messages instead** and prefix your own lines with `Me:`. The reader handles text, including emoji. It does not transcribe voice notes or interpret pictures. The model is asked to match the chat’s language and script. Check its output before sending. There is no external event feed in this version.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:chrome
```

The unit tests cover date boundaries, mixed date formats, speaker labels, payload limits, permissions and API errors. The browser suite opens Chrome’s native side panel in a temporary profile, intercepts a fictional WhatsApp page and mocks Sarvam. It verifies request contents, editing and copying, removal of private lines, switching chats during generation and clearing credentials. A disposable test copy substitutes a page button for the native toolbar click. The production manifest contains no test script or persistent WhatsApp permission.

For a live smoke test, use **Paste messages instead** with this fictional exchange. Check the speakers, select **Warm**, then click **Suggest replies**.

```text
Them: I finally signed up for music lessons!
Me: Maa! When do you start?
Them: Just got back from my first class 😊
```

Look for two distinct replies and a question about the class. The drafts should leave room for her to tell you how it went.
