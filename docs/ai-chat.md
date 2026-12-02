# AI chat

The AI button (sparkle) in the top bar opens a floating chat window in **3D Design** and **Laser**.
Ask about the design, or describe what to make: the AI builds and changes it with the same commands
you use. Every change it makes is one undo step named "AI: …", and **Undo this reply** takes back a
whole reply. Tick **Ask before edits** to approve each change (Apply / Skip / Apply all).

## Setting up

Settings → AI:

- **Anthropic (Claude)**: paste an API key from console.anthropic.com, then **Test connection**.
  The default model is `claude-opus-5-5`; **Effort** trades speed and cost against care.
- **Local / OpenAI-compatible**: a model server such as Ollama (`http://localhost:11434/v1`) or
  LM Studio (`http://localhost:1234/v1`). Pick a model from the list. In the browser the server
  must be on the same computer; the desktop app can use one elsewhere.

## Checking its work

Before it says something is done, the AI checks it:

- **`check_design`** runs the same checks as **Print check**, and names the shapes that have problems:
  - shapes floating in mid-air;
  - holes that cut nothing because they aren't grouped with a solid;
  - parts that aren't closed solids;
  - thin walls and overhangs;
  - whether the design fits the printer.
- **`look_at_design`** takes pictures of the design (up to four views, framed on chosen shapes). **xray** makes solids see-through to show holes and parts inside. Your own view doesn't change. The pictures appear in the tool's entry in the chat; click one to see it bigger.

Tools take shapes by id, or by the name shown in the Objects list ("Lid", "Box 2"). When two shapes share a name, use "Lid#2" for the second.

## Cost

Under each reply is what it used, for example "≈ $0.07 · 3 requests · 44k tokens in (90% from the cache) · 2.1k out". Every tool call is a separate request. The cost is worked out from list prices.

The conversation is cached as it grows, so each step reads earlier messages from the cache at a fraction of the input price. The system prompt and tools are kept in the cache for an hour, so a pause between messages doesn't make you pay for them again.

## Copying

Chat text can be selected and copied with Ctrl+C. Right-click for **Copy** (the selected text) or **Copy message** (the whole message).

## Variables

The AI can use the design's variables (the **ƒx** card) like you do: "make the wall thickness a
variable and link the box's height to it", "set w to 50". It can create, change, rename and delete
variables (`set_variable`, `delete_variable`, `list_variables`), and link a shape's size, position,
settings (such as Sides) or radius for all edges to a formula (`link_field`, `unlink_field`). Each
change is one undo step. The design summary it gets lists the variables and every shape's links.

## Web access

With Anthropic, **Web access** (on by default, in Settings → AI) lets the AI search the web and read
pages, for example to look up a screw size or a board's mounting holes. Anthropic runs the searches
on its side ($10 per 1,000 searches, plus the extra text read). Searches and pages read show as chips
in the reply, and cited pages are listed as Sources. If web search isn't enabled for the
organisation, an admin can turn it on in the Claude Console.

Other models (a local model, or Anthropic with Web access off) get **fetch_page** in the desktop
app: it reads a public web page as text. The desktop app fetches it and refuses anything on this
computer or the local network (including after redirects), so it can never reach a printer, laser
or router. It isn't available in the browser, which can't read other sites.

## Privacy and safety

- Each message sends a summary of the design (names, sizes, positions, the selection) and the
  results of the AI's tool calls to the provider. **Attach view** adds a picture of the view.
- Desktop: keys are encrypted with the system keychain and stay in the main process; the window
  never sees them, and an Anthropic key can only go to api.anthropic.com.
- Browser: the key is kept for the open tab only, unless you tick **Remember on this device**.
- The AI has no way to connect to, start, pause, frame, home or jog a laser or printer, or to send
  G-code, and it doesn't work in the Slicer. Locked shapes are left alone.

## Code

`src/renderer/ai/`: `tools.js` (3D tools), `moretools.js`, `vartools.js` (variables), `lasertools.js`, `schema.js` (input checks),
`providers.js` (Anthropic and OpenAI-compatible adapters), `chat.js` (the loop), `config.js`
(settings, keys, the desktop request bridge), `window.js`, `settings.js`. Desktop side:
`electron/ai.js`. Tests: `npm run test:ai` (adapters) and `tools/smoke-ai.js` (in `npm run test:all`).
