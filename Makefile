# FreeChat Makefile — multi-file app, no build step.
# Termux + Linux. TMPDIR honored via environment.

TMPDIR ?= /data/data/com.termux/files/usr/tmp
PY ?= python3

.PHONY: check lint test start clean

# Gate: syntax, JSON, stylesheet sanity, and the real test suite.
check: lint test
	@echo "check: OK"

lint:
	@for f in js/app.js js/chat.js js/core.js js/github-mcp.js js/idb.js js/markdown.js js/mcp.js js/timed-themes.js js/wolfram-mcp.js sw.js; do \
		node --check "$$f" || exit 1; \
	done
	@$(PY) -c "import json; json.load(open('manifest.webmanifest')); print('manifest JSON: OK')"
	@$(PY) -c "import xml.etree.ElementTree as ET; ET.parse('sitemap.xml'); print('sitemap XML: OK')"
	@echo "lint: OK"

test:
	@node tests/test_core.mjs
	@node tests/test_timed_themes.mjs

	@node --loader ./tests/loader.mjs tests/boot-smoke.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/boot-smoke.mjs
	@node --loader ./tests/loader.mjs tests/test_app_quota.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_quota.mjs
	@node --loader ./tests/loader.mjs tests/test_app_citations.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_citations.mjs
	@node --loader ./tests/loader.mjs tests/test_app_export.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_export.mjs
	@node --loader ./tests/loader.mjs tests/test_app_custom_themes.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_custom_themes.mjs
	@node --loader ./tests/loader.mjs tests/test_app_custom_fonts.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_custom_fonts.mjs
	@node --loader ./tests/loader.mjs tests/test_app_think_preview.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_think_preview.mjs
	@node --loader ./tests/loader.mjs tests/test_app_install.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_install.mjs
	@node --loader ./tests/loader.mjs tests/test_app_enter_send.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_enter_send.mjs
	@node --loader ./tests/loader.mjs tests/test_app_drafts.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_drafts.mjs
	@node --loader ./tests/loader.mjs tests/test_app_prompts.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_prompts.mjs
	@node --loader ./tests/loader.mjs tests/test_app_miniapps.mjs 2>/dev/null || node --experimental-loader ./tests/loader.mjs tests/test_app_miniapps.mjs

# Local preview (needed for ES modules + service worker; file:// won't work).
start:
	@echo "http://127.0.0.1:8791/"
	@$(PY) -m http.server 8791 --bind 127.0.0.1

clean:
	@rm -rf node_modules .DS_Store