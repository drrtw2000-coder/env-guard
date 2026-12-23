# Env Guard Pro — Terms Note (plain language, non-legal)

This note supplements the MIT `LICENSE` for Env Guard v0.1.0. It is an honest description of how the optional paid Pro license works; it is not legal advice.

## Free core (MIT)

- The free core extension code and source are licensed under the MIT License (see `LICENSE`, copyright (c) 2026 drrtw2000-coder).
- MIT permits use, copy, modification, merge, publish, distribute, sublicense, and/or sale of the free core code, subject to preserving the copyright and permission notice. The software is provided "as is", without warranty.
- Free features never require a key, account, network access, or telemetry.

## Optional Pro (paid entitlement)

- **Price:** USD 29 one-time, no subscription. Checkout: **https://buy.polar.sh/polar_cl_9UhTf0DmS7HNOchOfhWAJkcVQmuVO1mhIspDe26aHaQ**. Support: **https://github.com/drrtw2000-coder/env-guard/issues**.
- **What Pro unlocks:** Markdown/JSON scan report export, `.env.example` generation from a `.env` file, custom regex rules (`envGuard.pro.customPatterns`), and ignored variable names (`envGuard.pro.ignoreKeys`).
- **Delivery:** After purchase, a license key in `EG1.<payload>.<signature>` format is sent to the email address on your order. Paste it into VS Code Settings → `Env Guard › Pro: License Key` (`envGuard.pro.licenseKey`, machine scope). No account is created.
- **Verification:** Keys are verified offline inside the extension with an embedded Ed25519 public key. No license server call, no account, no telemetry. No private key or secret material ships in the VSIX.
- **Honesty — not DRM:** The extension is readable JavaScript and the public key is visible; the check is an honest entitlement prompt, not copy protection. Anyone can edit the source.
- **Expiry / revocation:** Offline keys remain valid until their `expiresAt` date (optional; may be null). Online revocation and online store key validation are not implemented in v0.1.0; revocation levers are expiry dates or issuing replacement keys/rebuilds.
- **Refunds:** Refund terms are stated on the checkout page. Refunds do not revoke an already-delivered offline key; please do not share keys you have been refunded for.
- **No additional guarantees:** Purchase buys the v0.1.0 Pro entitlement as-is. No subscription, no cloud sync, no support SLA, no guaranteed updates, no fitness-for-purpose guarantee.
- **Privacy:** The extension collects no telemetry and makes no network requests. The checkout provider processes payment/order data under its own terms and privacy policy. Do not send real `.env` values in support requests.
