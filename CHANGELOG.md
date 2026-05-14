# Changelog

All notable changes to MacWright will be documented in this file.

This project follows a pragmatic pre-1.0 changelog style. Dates use ISO format.

## 0.1.0 - 2026-05-14

### Added

- Initial public-ready MCP server for macOS desktop automation.
- 72 MCP tools across screenshots, visual parsing, mouse, keyboard, scroll, clipboard, windows, native Accessibility UI, Safari automation, shell, AppleScript, waits, and notifications.
- Setup/doctor script for dependency checks, macOS permission preflight, OmniParser checks, and MCP config output.
- Hermes Agent usage guidance through on-demand `mcporter` calls and optional native MCP configuration.
- GitHub Actions workflow for build and MCP schema checks.
- Contributing and security policy documents.

### Fixed

- Sanitized AX hit-test values so mouse-position output does not leak JavaScript bridge objects such as `[object Ref]`.

### Notes

- `npm run ci` is safe for GitHub Actions.
- `npm test` is a local real-desktop smoke suite and requires a Mac with the relevant permissions granted.
