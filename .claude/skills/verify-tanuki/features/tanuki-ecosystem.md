# tanuki-ecosystem

`GET /api/ecosystem-status`: read-only. Probes `<probe>/api/health` of risu and kame (1.5s timeout). Tanuki is not probed.

Env: probe `RISU_PROBE_URL`, `KAME_PROBE_URL` (defaults `http://127.0.0.1:8788`, `http://127.0.0.1:8791`); link `RISU_LINK_URL`, `TANUKI_LINK_URL`, `KAME_LINK_URL` (defaults `http://{risu,tanuki,kame}.hana-server`). Trailing slash stripped.

Returns `200 {"risu":"up|down","kame":"up|down","links":{risu,tanuki,kame}}`. A sibling that refuses, times out or answers non-2xx is `"down"`; the endpoint still returns 200.

The web bar (`apps/web/src/EcosystemBar.tsx`) renders above every view, polls this every 30s, and shows tanuki as a highlighted plain link (no dot) and risu and kame as dot + link, each linked to `links.<id>`.

Drive: `yagura evidence run --page tanuki-ecosystem -- .claude/skills/verify-tanuki/scripts/drive-ecosystem.sh`
UI drive (headless Chrome, both views): `yagura evidence run --page tanuki-ecosystem -- .claude/skills/verify-tanuki/scripts/drive-ecosystem-ui.sh`
