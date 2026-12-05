# tanuki-ecosystem

`GET /api/ecosystem-status`: read-only. Probes `<base>/api/health` of risu and kame (1.5s timeout) and reports tanuki itself as up.

Env: `RISU_URL`, `KAME_URL`, `TANUKI_URL` (defaults `http://risu.hana-server`, `http://kame.hana-server`, `http://tanuki.hana-server`; trailing slash stripped).

Returns `200 {apps:[{id,name,url,up}]}` for ids `risu`, `tanuki`, `kame`, in that order. A sibling that refuses, times out or answers non-2xx has `up:false`; the endpoint still returns 200.

The web bar (`apps/web/src/EcosystemBar.tsx`) renders above every view, polls this every 30s, and links each name to `url`.

Drive: `yagura evidence run --page tanuki-ecosystem -- .claude/skills/verify-tanuki/scripts/drive-ecosystem.sh`
UI drive (headless Chrome, both views): `yagura evidence run --page tanuki-ecosystem -- .claude/skills/verify-tanuki/scripts/drive-ecosystem-ui.sh`
