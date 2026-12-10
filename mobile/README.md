# Stickman Handyman iPhone app

The app uses the existing admin API. Sign in with an admin email/password, not an
Expo password or API key. Expo login is separately required to open development
projects. Never put Stripe secret keys or admin passwords in `EXPO_PUBLIC_*` values.

The app is maintained in this repository's `mobile` folder. Commit source, tests,
and the dependency lockfile here. Keep local `.env` files, signing credentials,
and generated builds out of Git; `.env.example` is the configuration template.

## Development from Windows

Run these commands from this directory. Use `npm --prefix mobile run <script>` if
your terminal is at the repository root.

- `npm start`: Expo Go preview with file watching disabled for the network drive.
- `npm run start:native`: installed development-build preview, also without watching.
- `npm run start:watch`: Expo Go with Fast Refresh, for a local disk checkout only.
- `npm run start:native:watch`: native development build with Fast Refresh, for a
  local disk checkout only.

Metro file watching fails on the current network share. Restart the preview after
changes there, or move development to a local checkout. Stop the previous preview
before starting another. Both devices must be on a reachable LAN; set
`REACT_NATIVE_PACKAGER_HOSTNAME` to the PC's Wi-Fi IPv4 address if the QR code picks
another network adapter. Do not use the phone's loopback address for the API.

The installed Stripe Terminal beta.34 package has a Unix-only `postinstall`
cleanup command (`rm`). On Windows, dependency installation currently requires:

```powershell
$env:npm_config_ignore_scripts = 'true'
npm ci
Remove-Item Env:\npm_config_ignore_scripts
```

This skips install lifecycle scripts for this command, not native compilation by
EAS. Revisit this workaround when upgrading Stripe Terminal. Do not edit
`node_modules` to patch the dependency.

`expo-font` is a direct native dependency required by `@expo/vector-icons`, with
its config plugin enabled. Keep it in the manifest and lockfile for standalone
builds, even when icons appear correctly in Expo Go.

## Install your native development app

Expo Go cannot test Face ID or Stripe Terminal. Your Apple Developer membership
lets EAS cloud-build/sign the iPhone app from Windows; local Xcode is not needed.
Account authorization, device registration and signing must be completed by you.

On the current mapped network drive, Git reports a UNC repository root while EAS
sees a `Z:` project path. Mixing these roots makes the cloud builder look for
`build/Z:/.../mobile/package.json`. For builds from this checkout, explicitly use
the mobile directory as the upload root in the same PowerShell terminal:

```powershell
Set-Location 'Z:\Personal\StickmanHandyman\stickman_handyman_website\mobile'
$env:EAS_NO_VCS = '1'
$env:EAS_PROJECT_ROOT = (Get-Location).Path
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest device:create
npx eas-cli@latest build --platform ios --profile development
```

For the approved Tap to Pay app, replace the last command with:

```powershell
npx eas-cli@latest build --platform ios --profile development-tap-to-pay
```

Both environment variables are required for this workaround; disabling VCS alone
still lets EAS discover the conflicting Git root. It does not initialize, change
or upload Git history. `mobile/.easignore` excludes dependencies, generated builds,
local environment files and signing keys from the mobile-only upload. Configure
build environment values through EAS rather than including secret files.
After building, clear these temporary overrides before other projects:

```powershell
Remove-Item Env:\EAS_NO_VCS
Remove-Item Env:\EAS_PROJECT_ROOT
```

Keep the checked-in development profiles if `build:configure` proposes changes.
Install the resulting development build on your registered iPhone, then run
`npm run start:native` and open its QR code. The native URL uses the
`stickmanhandyman` scheme. Rebuild whenever native dependencies, entitlements or
config-plugin options change. JavaScript/layout-only edits do not need a new build.

## Standalone TestFlight app without Tap to Pay

The `production` profile creates a store-distribution build with automatic build
number increments. It explicitly sets `EXPO_PUBLIC_TAP_TO_PAY_ENABLED=false`, so
the restricted Apple entitlement and all contactless-payment actions are omitted.
Invoice payment links, biometrics, gallery management and other admin workflows
remain available. The standard `development` profile also disables Tap to Pay;
only `development-tap-to-pay` opts in.

Use the same mobile-only upload-root environment variables shown above, then run:

```powershell
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest submit --platform ios --profile production --id <completed-build-id> --no-auto-testflight-setup
```

Submit the identified successful build, not an unrelated latest build.
The submission profile selects the existing App Store Connect app. Its API key
is managed through EAS credentials, not checked into this repository. This
command does not automatically create tester groups or invite additional users.
TestFlight requires App Store Connect signing/submission credentials and Apple
processing before installation. Once installed, it runs without Metro or a
computer connection. It is not a public App Store release.
This app does not yet configure EAS Update: TestFlight updates currently require
another build. Enabling Tap to Pay later requires distribution approval and a
new native build, not just a JavaScript update.

## Face ID / Touch ID

The app shows the Stickman Handyman logo while starting and during biometric
unlock. If authentication fails or is canceled, the unlock screen offers retry
and password recovery. Without Face ID, an existing valid session is restored;
otherwise the app shows the email and password form.

Open editors and unpublished gallery changes stay in memory while switching apps,
including while Face ID locks the screen. They are discarded on sign-out or
password recovery, and cannot be restored if iOS terminates the app. Save your
work before closing the app or leaving it for a long time.

1. Sign in normally, open **Account** from the top navigation bubble, then select
   **Enable Face ID / Touch ID**.
2. Authenticate to opt in. A revocable device credential is stored in
   biometric-protected, device-only Keychain storage; the app never stores the
   admin password.
   The app stays unlocked after setup if you keep it open.
3. Backgrounding or manually locking the app hides admin screens. After a successful
   biometric scan, returning from the background within five minutes reopens the
   app without another scan if the admin session is still valid. The window does
   not extend on each return and is kept only in memory. Launching the app again,
   session expiry, or a manual lock requires authentication. Unlock reads the
   protected credential and exchanges it for a short-lived admin session before
   showing records. After a manual lock, tap the unlock
   button to start authentication without leaving the app.
   The app waits for the iOS prompt to close before checking the saved session.
4. Each successful biometric sign-in resets a 30-day inactivity limit. Signing
   out revokes the device credential; an admin password change invalidates it.
   Expired/revoked credentials and changes to enrolled biometrics require password
   sign-in again. **Use email and password** removes the saved biometric setup;
   enable it again after signing in.

Normal admin sessions still expire after 12 hours by default and backend restarts
invalidate them. The device credential survives restarts and can obtain a new
session after biometric authentication. Face ID is not a password-reset mechanism.

## Native admin workspace

Shared invoice and agreement PDFs use the website's admin download filenames,
such as `StickmanHandyman_0014.pdf` and `StickmanHandyman_MC-014_Agreement.pdf`.

The logo header has been removed. Overview lists unpaid invoices and ongoing jobs
with tappable records and the total outstanding balance, plus separate **New
invoice** and **New client** actions. The account-summary card is no longer shown.
Contractor cards show unpaid payouts on customer-paid invoices and open the
contractor's individual payout records.
Tap the top navigation bubble to expand it and see all sections without
scrolling. Use it to navigate between Overview, Clients, Invoices,
Maintenance contracts, Labor contracts, Contractors, Gallery, and Account; there is no
bottom tab bar. Record lists support search, status filters and pull-to-refresh.
Invoices and contracts also support filtering by client.
The bubble collapses when a section is selected and stays above the scrollable
content. New-record buttons, search and
filters scroll with each record list rather than occupying a fixed panel.

- **Clients:** create/edit accounts, billing/service addresses and associated
  businesses; manage client login credentials; view invoices; merge another client
  into the account as a business; remove eligible accounts. Details group
  **Business accounts** and **Service addresses** under separate headings and
  offer **View invoices**. The client editor matches the website's Name, Street
  Address, City, State, and optional ZIP Code fields. Add/remove service addresses
  and businesses individually with the same structured address fields. Existing
  unedited address strings and business IDs are preserved.
- **Invoices:** create/edit invoices and ongoing jobs, assign contractor hours,
  add materials/other items, select billing businesses and matching contracts,
  automatically display server pricing, finalize jobs, mark paid/unpaid, remove eligible records,
  and share invoice PDFs or Stripe checkout links.
  New invoices start at **Select a client**, without choosing an account for you.
  When a client has one address, new invoices omit a separate service address
  and use the client address for contract matching. Additional addresses can be
  selected; existing invoice service addresses are preserved when editing.
  Job name/description fields appear only when **Ongoing job** is selected.
  Compact **+ Contractor name** buttons add hours for that specific contractor;
  **+ Materials** and **+ Other** appear alongside them in the same action group.
  There is no contractor-hours heading, manual-total override, or pricing-preview
  button in the invoice form. Its bottom total updates automatically after edits,
  showing loading or validation/API errors instead of stale amounts. Subtotal
  appears only when the total includes a deduction.
  Materials use a single amount field. Other items have description, quantity and
  unit amount fields so they can be priced. Existing material quantities are
  combined into their total amount on edit without changing the saved total.
  Hours rows show **Hours**, with Remove aligned to the input; quarter-hour
  validation remains in effect. Existing hours can still be adjusted or removed.
  The admin-only work log shows dated contractor-hour changes on ongoing jobs,
  including corrections, and stays available after finalization. Dates default to
  the save date and can be adjusted. Earlier changes cannot be reconstructed;
  the log is informational and does not change billing or contract-hour pools.
  Contract selection shows
  maintenance coverage/tier or the labor project type/title, not contract numbers.
- **Maintenance / Labor:** separate contract lists and editors, including custom
  maintenance benefits and fixed/hourly labor estimates. View/share PDFs, activate
  drafts, generate signing links, upload/view/remove PDF documents, track manual
  maintenance cycle payments, cancel maintenance agreements, and remove eligible
  contracts. Signing links are shared manually; no email is sent.
- **Contractors:** edit profiles and base rates, deactivate or remove eligible
  contractors, inspect yearly/quarterly/monthly earnings,
  and independently mark contractor payouts paid/unpaid. Owner earnings follow
  invoice payment status; contractor totals follow payout status. Recording a
  payout does not transfer money.
  Contractor details do not offer invoice/job navigation; open records from
  **Invoices** or Overview instead.
- **Account:** biometric setup/locking, API environment/payment setup information,
  and sign out. Security settings no longer appear on Overview.

### Gallery

Open **Gallery** from the top navigation bubble. Enter a new project title, choose
photos from the system photo library, and publish. Tap an existing project card
to expand its photos. Hold a photo briefly to lift it, then drag the visible
thumbnail to rearrange it or into the fixed trash area to remove it. Drag near
the list edges to scroll through longer projects. The first photo is the cover;
**Save Changes** publishes the edit and regenerates the center-cropped cover.
VoiceOver photo actions also support moving earlier/later and removing a photo.
At least one photo must remain in an existing project.

Project cards use a compact single gap. The trash target appears only while a
photo is being dragged, as an overlay rather than resizing the list when a
project is opened. Inline native buttons use the list's safe-area handling.

To remove an entire project, expand it and choose **Delete Project**, then confirm.
This immediately removes it from the shared website/mobile gallery and deletes
its managed photos. Original website projects can also be removed from the
gallery, but their original source images are retained. Deletion cannot be undone
in the app. A failed request keeps the editor and its draft; a project changed
elsewhere must be reopened before it can be deleted.

The app prepares full-size originals on the device as JPEGs at quality 75,
downsampling without enlarging to a maximum width of 1600 pixels and maximum
height of 3200 pixels. Only the prepared copies are uploaded, and the server
still strips image metadata before publishing. The upload limits apply to these
copies: 10 new photos per save, 8 MB per file and 40 MB total. Add more photos to
the same project in subsequent saves.

Uploads use the same authenticated multipart gallery API and stale-edit checks
as the website. Failed saves keep the draft and
display the API error. Switching/collapsing edited projects or leaving Gallery
asks before discarding changes. Pull-to-refresh reloads the project list without
silently replacing an open draft. New-project photos and edits to an existing
project are separate drafts.

Deploy the gallery backend routes before testing against the production API.
`expo-image`, `expo-image-picker` and `expo-image-manipulator` work in Expo Go;
an older installed native
development client needs a rebuild to include these new native modules and photo
permission configuration. Gallery requests use `expo/fetch` with file-backed
multipart bodies; credentials remain in the existing authenticated request path.

The picker does not request EXIF details. Uploaded files may still contain
metadata, so the server rotates them correctly and encodes metadata-free JPEG
photos and covers before publication. GPS/EXIF, XMP, and IPTC are not retained in
published uploads; photo-library originals are not modified.

Shared form controls use the website's white fields, gray borders, dark text and
neutral focus/selection colors. Buttons follow the website's dark slate primary,
outlined secondary/destructive, and compact contractor-action styling, while
retaining mobile touch targets. Dropdowns expand in place; tap the same selector
again to close without changing a value, or select an option to close and apply it.
There is no extra Close menu button. Toggles use website-style checkboxes. These controls deliberately
replace the system-tinted native selectors to match the requested website styling.

On iPhone, sign-in, record forms and searchable lists use native automatic keyboard
insets to scroll the focused input into view when the keyboard opens or changes
height. Drag to dismiss the keyboard interactively; form buttons and dropdowns
remain tappable while typing. The record-sheet heading stays outside its scrolling
form, without an additional keyboard-padding wrapper.

Pricing, saved pay rates, retainer eligibility, contract balances, permissions and
deletion/payment safeguards remain server-controlled. Invoice drafts request
automatic pricing after a short debounce; saving recalculates it on the server
without sending a manual total. Manual
paid/unpaid actions only update records; they do not charge or refund cards.
Existing Face ID locking, payment-link sharing and gated Tap to Pay remain available.
Successful mutations refresh the API data; failed saves retain the form and show
an error. A failed refresh is shown explicitly rather than reporting an empty account.

Deploy the backend preview update together with this app: invoice edit previews
include `invoiceId` to exclude that invoice from its own contract balance and retain
historical contractor rates. Ongoing-job previews do not apply contract credits
until finalization. Native UI/document-picker dependencies require inclusion in the
first development build (or a rebuild of an older installed development client).

## Stripe invoice payment links

Open an unpaid invoice and select **Share Stripe payment link** to send an
invoice-specific hosted Stripe Checkout URL through the iPhone share sheet.
The backend uses the saved invoice amount and reuses an eligible Checkout session.
These are invoice Checkout URLs, not reusable catalog links from Stripe's
Payment Links product. Paid/void/ongoing and zero-value invoices cannot collect.
The signed Stripe webhook is responsible for payment updates.

In a Tap-to-Pay-enabled build, open an unpaid invoice for its **Tap to Pay on
iPhone** action, scoped to that saved invoice. In Expo Go or a build without the
Terminal native module, an opted-in action explains the native-build/setup
requirement rather than attempting an unsupported charge. Builds with the
feature flag disabled omit the action entirely.
Supported entitled builds show the actual collection and status-check controls.
Paid, void, ongoing and zero-value records do not offer contactless collection.

## Tap to Pay on iPhone (US)

This implementation collects the saved USD invoice total using Stripe Terminal,
with automatic capture. It does not collect card data in JavaScript and does not
add tips or offline payments.

Before enabling:

1. Request Apple's Tap to Pay **development entitlement** for
   `com.stickmanhandyman.admin`. Distribution/TestFlight/App Store release needs
   Apple's corresponding distribution approval, provisioning and Stripe/Apple's
   required merchant education/review. See
   [Stripe's Tap to Pay requirements](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay?platform=ios).
2. Configure a US Stripe Terminal location in the same Stripe account/mode used by
   the API. Start with a separate test backend/data directory and test keys.
3. Set these **backend-only** environment variables:

   ```text
   STRIPE_TERMINAL_ENABLED=true
   STRIPE_TERMINAL_LOCATION_ID=tml_your_location
   STRIPE_TERMINAL_SIMULATED=true
   ```

   The existing `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` must also be set
   on the backend, never the phone. Simulated mode is rejected with a live key.
   Simulated successes mark test invoices paid; never point simulation at live data.
4. Deploy the backend changes, configure its signed `/api/stripe/webhook` endpoint
   for `payment_intent.succeeded`, `payment_intent.processing`,
   `payment_intent.payment_failed` and `payment_intent.canceled` in addition to
   existing Checkout events. Do not remove the existing event subscriptions.
5. After entitlement approval, build the `development-tap-to-pay` profile.
   This profile enables the native entitlement and client feature flag. Start
   Metro with the matching public flag:

   ```powershell
   npx eas-cli@latest build --platform ios --profile development-tap-to-pay
   $env:EXPO_PUBLIC_TAP_TO_PAY_ENABLED = 'true'
   npm run start:native
   ```

   Set `EXPO_PUBLIC_API_URL` to your HTTPS test API for both build and Metro
   environments; the default is the live API. Configure EAS environment values
   before building against a test backend.
6. Open an unpaid USD invoice and select **Collect with Tap to Pay on iPhone**.
   Grant location access and accept Apple's merchant terms when prompted.
   Simulation is visibly labeled. To test real contactless reading, disable
   `STRIPE_TERMINAL_SIMULATED` and use a supported physical iPhone (XS or newer,
   with a currently supported non-beta iOS version). Follow Stripe's test guidance
   before enabling live charges.

The backend expires an open online link before starting contactless collection.
Switching back to a payment link cancels an unsubmitted Terminal intent. Submitted
or processing payments block invoice edits/deletion and duplicate collection.
After interruption, use **Check Tap to Pay payment status** before retrying. Only
verified Stripe state or the signed webhook marks an invoice paid; a phone-side
success alone is not trusted.

## Validation

```powershell
npm run typecheck
npm run lint
npm test
```

Also run `npm run check` and the payment tests from the backend directory after
payment API changes. Automated checks cannot verify Apple signing, entitlement
approval, Keychain/Face ID prompts or NFC payments. Verify on the installed app:
biometric cancellation, background locking, expired sessions, changed biometrics,
payment cancellation/decline/interruption, status reconciliation, link-to-tap
switching, webhook updates and prevention of repeat charges.
Before using the new admin workspace on live records, test each section on your
iPhone against a test API: create/edit/reopen records, failed saves, filtering,
job finalization, pricing previews, PDF sharing/upload, signing links, manual cycle
payments, contractor payout tracking, and confirmation/cancellation of deletions.
