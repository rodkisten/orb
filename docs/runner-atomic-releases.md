# Atomic runner releases

The supervisor requires a healthy existing runner and drains admission before activation. The candidate is copied into `/opt/orb/runner-releases/<sha>` with its compiler and identity. The systemd unit follows `/opt/orb/runner-current`; activation swaps that symlink using rename. On failure the previous link and unit are restored and authenticated identity is checked. Admission stays closed on failure. The legacy installation is retained for first-transition rollback.

Do not retry a failed activation blindly: inspect the retained `/opt/orb-admin/activation.*` snapshot, service health and admission state. Existing candidates are deliberately rejected rather than reused. Do not remove active or previous releases; retention is manual until a safe garbage collector is implemented. The compiler remains pinned to 5.9.3. Contract tests are not a substitute for a real VPS recovery drill.
