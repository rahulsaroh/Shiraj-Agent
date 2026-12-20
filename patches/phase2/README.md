# Windows confined backend

Use a fresh working directory in a Windows x64 Visual Studio developer shell with Rust 1.95 MSVC, Git and the AionCore build prerequisites. Supply the two trusted Git repository URLs or paths as arguments. The script creates sibling checkouts, verifies each patch digest and applies it at the revision in sources.json. Never run it inside an existing native checkout.

    pwsh -File path/to/patches/phase2/build.ps1 -CoreSource <AionCore> -AgentSource <AionRS>

The default Cargo output is aioncore-proto/target/debug/aioncore.exe. Set AIONUI_BACKEND_BIN to its absolute path for the acceptance process only. Set AIONUI_BUNDLED_MANAGED_RESOURCES to the absolute resources/bundled-aioncore/win32-x64/managed-resources path. Use a fresh out/main/builtin-mcp-org.js from the desktop build. The binary hash in sources.json identifies the original development build, not a deterministic build requirement.

The build also applies the provider quota patch. The chat composer reads subscription quota from the active conversation through this backend. Codex queries its app-server, Antigravity reads the selected model group from its usage command, and Claude returns the latest unexpired utilization its CLI reported during the session.

    bun run vitest run tests/integration/org/phase2-confined-dispatch-acceptance.integration.test.ts --reporter=verbose

Do not install the binary or change production eligibility during verification.
