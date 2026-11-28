# Design --p1-native-host

## D1 - Serve the P0 UI from a WebView2 virtual host, not `file://`

**Decision.** `CoreWebView2.SetVirtualHostNameToFolderMapping("app.aether.local", <repo>/src, DenyCors)`
and navigate to `https://app.aether.local/index.html`.

**Why not `file://`?** The P0 entry is `<script type="module">`. Chromium blocks ES module
loading from `file://` origins, and `<track src>` behaves inconsistently --the UI would
fail in a way that looks like a host bug.

**Why not the dev server?** `npm run dev` requires Node and a live process; it is a
development convenience, not a desktop runtime. Embedding it would make the shipped app
depend on a second process.

**Consequence.** The page has a normal `https` origin backed by local files. Relative
CSS, ES modules, `fetch()`-based fixture loading and subtitles all behave as they do in
the browser, with zero network traffic (verified: 16 resources, 0 external).

## D2 - `src/` stays the single authoritative UI copy

The host never copies or forks the UI. `UiRoot.Find()` walks up from the executable
looking for `src/index.html`; the nearest ancestor that contains it wins. This means the
app always renders exactly the committed P0 sources --no drift between "the UI we test in
the browser" and "the UI we ship".

Packaging (later stage) will replace only this resolver: the directory gets embedded as an
application resource and extracted/mapped at start-up. Nothing else changes.

## D3 - Message protocol: allow-list, not a command interpreter

```
UI ->host:  { "v":1, "type":"host.ping",       "payload": {...} }
host ->UI:  { "v":1, "type":"host.pong", "ok":true,  "payload": {...} }
            { "v":1, "type":"host.error","ok":false, "code":"UNKNOWN_MESSAGE_TYPE", "message":"..." }
```

Rules enforced in `MessageDispatcher` (no WebView2 dependency, so it is unit-testable):

| Rule | Behaviour |
| --- | --- |
| Missing/blank message | `MALFORMED_JSON` |
| Not JSON | `MALFORMED_JSON` |
| `v != 1` | `UNSUPPORTED_PROTOCOL_VERSION` |
| no `type` | `MISSING_TYPE` |
| `type` longer than 64 chars | `INVALID_PAYLOAD` |
| type not in the handler table | `UNKNOWN_MESSAGE_TYPE` |
| handler threw | `INTERNAL_ERROR` (exception **type** only is logged) |

**Security boundary.** The only capabilities reachable from the page are the handlers
registered in the constructor. There is no generic invoke, no shell, no process creation,
no filesystem API, and no environment/host-path leakage in any response. `host.getInfo`
returns product/stage/versions/architecture only.

Playback verbs (`player.open`, `player.play`, -- are registered but always answer
`ENGINE_NOT_CONNECTED` --the skeleton never pretends.

The host additionally rejects any message whose `Source` is not the local UI origin, so a
page that manages to load elsewhere cannot talk to the bridge.

## D4 - Rotation stays in the web layer (for now)

The accepted R2 layout maths live in `src/js/rotation.js` and are untouched. P1-1 adds no
native geometry adapter because there is no native video surface yet.

When libmpv arrives (P1-2+), two options remain open and neither is claimed proven:

1. **`wid=HWND`** --libmpv renders into its own child HWND that the host positions under
   the WebView2 content. Simplest; requires an overlap/z-order strategy between the
   WebView2 surface and the native child.
2. **libmpv render API** --the host supplies a D3D11/OpenGL context and composites frames
   itself. More work, but avoids two competing surfaces and gives exact control.

P1-1 measured only the WinForms + WebView2 composition (window bounds, DPI, resize); it
did **not** test either libmpv option, so no claim is made here.

## D5 - DPI configuration in the project, not the manifest

WinForms generates the DPI manifest entry itself and warns (`WFO0003`) when a custom
manifest also declares it. `ApplicationHighDpiMode=PerMonitorV2` in the csproj is the
supported path, so `app.manifest` keeps only the OS compatibility declaration.

## D6 - Test hook instead of manual-only verification

`--cdp-port=<n>` adds `--remote-debugging-port` to WebView2's browser arguments, letting
the automated suite attach to the real embedded renderer. It is:

- **Debug builds only** - the whole path is compiled out of Release (see D8),
- opt-in only (never present unless passed on the command line),
- validated (`1024..65535`),
- bound explicitly to `127.0.0.1`, not merely defaulting there,
- unreachable from the page (it is a browser-process flag, not a JS API).

Without it the suite can only take screenshots; with it, message round trips and layout are
asserted programmatically.

## D7 - Mapping scope is `src/` only (HOST-003-A)

P1-1 initially mapped the **repository root**, which let the page's origin read `docs/`,
`openspec/`, `.gitignore`, `package.json` and anything else not git-ignored. Nothing outside
`src/` is needed to render the player, so the mapping root is now `<repo>/src` and the page
lives at `https://app.aether.local/index.html`.

Verified by fetching from the live page: `/index.html`, all four stylesheets, `main.js`,
`rotation.js` and `media-engine.js` return 200; `/../docs/`, `/../openspec/`,
`/../.gitignore` and `/../package.json` all fail. `DenyCors` is retained.

**Known consequence:** the "load sample clip" button reads `test-media/` from the repository
root, which is now outside the mapping. The click degrades to its existing caught error path
(a toast), so the empty state and all player controls are unaffected. If the sample button
must work inside the host, `test-media/` will need to be mapped separately or embedded at
packaging time  that is a product decision for a later stage, not a P1-1 defect.

## D8 - DevTools and the CDP hook are compile-time scoped (HOST-003-B/C)

Both are governed by the standard `DEBUG` constant (measured: Debug -> `TRACE;DEBUG`,
Release -> `TRACE;RELEASE`), implemented with `#if`/`#else` rather than a `const bool`
guard so that no dead code survives and no CS0162 is produced.

- **DevTools**  `settings.AreDevToolsEnabled = BuildInfo.EnableDevTools`, which is a
  compile-time `true` in Debug and `false` in Release. No message, page script or CLI flag
  can change it.
- **CDP hook**  the entire parse path is absent from Release IL. Additionally, the port is
  range-checked (1024-65535) and the bind address is **explicitly** `127.0.0.1` via
  `--remote-debugging-address`, so loopback-only is an enforced invariant rather than a
  reliance on Chromium's default listen address.

Note on string literals: a `const string flag = "--cdp" + "-port="` is folded at compile
time and the finished literal lands in Release IL. The `--dump-info` probe therefore builds
the argument at runtime from a non-const local, and the Release binary was byte-scanned to
confirm `remote-debugging-port` / `remote-debugging-address` are absent.
