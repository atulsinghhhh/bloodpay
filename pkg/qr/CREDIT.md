# Credit

`qr.blood`, `qr_tests.blood` and `LICENSE` are copied unmodified from
https://github.com/adonm/blood-qr at commit `4df6dc4` (2026-12-29), by adonm, licensed Apache-2.0.
BloodPay does not claim authorship of these files. Changes to BloodPay's use of them go in `pkg/upi`, not here.
It was chosen over B-Kingston/bqr (~27,600 lines) because it is small (736 lines), has `caps: []`, no deps and no FFI.
Limits: QR versions 1-9, error correction level L, byte mode, max 230 bytes.
