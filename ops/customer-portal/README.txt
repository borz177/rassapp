Customer portal /my — deployment and storage

The release creates the portal schema idempotently; existing financial rows are not migrated.

Server creates only customer_portal_links, customer_portal_settings,
customer_portal_requisites, customer_portal_documents and the derived
customer_portal_number_revisions / customer_portal_number_revision_seq.
The data_items trigger customer_portal_number_changed_trigger only bumps this
derived revision on inserts/deletes of customers/sales and changes of owner,
type, id, sale startDate or customerId. It never rewrites financial records.
Payment/discount/status edits do not invalidate numbering. Customer references cascade on data_items deletion;
restoring a deleted customer does not restore the old access link.

Back up together with the database:
- server/.private/customer-portal.key (0600), or CUSTOMER_PORTAL_KEY_FILE;
- server/.private/customer-portal-files/, or CUSTOMER_PORTAL_DIRECTORY (encrypted published PDFs).
Keep these paths private and outside /uploads and /downloads. Do not regenerate a
missing key while encrypted records exist. The service refuses to do so.
Existing signing storage/key backups remain required for signed documents.

PUBLIC_APP_ORIGIN controls issued URLs and accepted production browser origin.
Use the public HTTPS origin, e.g. https://rassrochka.pro. Reverse proxy should
preserve no-store, no-referrer, noindex, CSP and X-Frame-Options response headers.

Link: 16 random bytes (22 base64url characters), expires after 90 days. Hash in
lookup column; recoverable token encrypted with AES-256-GCM. Rotation and revoke
are immediate for subsequent requests. Tokens are in the URL fragment and POST
bodies, never paths/query strings. Do not enable request-body logging here.

Only managers on active STANDARD, BUSINESS or BUSINESS_PRO plans, and admins,
manage their own customer links. TRIAL and START do not include this feature.
The API checks the plan on every management request. Revocation remains available
after downgrade or expiry. Employees/investors cannot
create or publish a portal. Existing customer access survives subscription expiry,
but owner blocking, deletion, link revocation or expiry prevents public reads.

The public entry has no owner auth, IndexedDB or service worker initialization.
It loads only its own ~21 KB stylesheet, system fonts and the customer React
entry. The main accounting CSS, splash image, custom fonts and PDF viewer/worker
are not loaded for the initial customer screen.
The browser requests /public/view with summary:true: balances, contract numbers,
product/status and next payment only. Full history/signing metadata is omitted.
/public/contract fetches the selected contract; /public/requisites runs only when
the customer opens payment details; PDFs still load only on a document click.
All endpoints recheck link validity and owner/customer/sale access. The former
full /public/view response remains available for old clients.
Visible-page refresh runs every minute; overlapping focus/pageshow events are
coalesced. Detailed JSON is cached for 30 seconds in page memory only (up to 15
contracts), invalidated on summary refresh/revocation and discarded on page exit.
Leaving a view aborts unfinished resource requests. No private persistent cache.
Fresh summary data immediately hides older cached payment history while the new
detail request is pending, including when that request fails. An open customer
page sees seller edits after successful server sync and refresh (automatic while
visible within one minute, or the refresh button); there is no push subscription.

Server numbering cache is scoped by owner and checked against the database
revision on every read; multiple processes observe the same committed changes.
It holds only IDs/numbers for up to 128 owners / 100,000 numbers, five-minute TTL,
coalesces concurrent builds, and bypasses cache for write transactions. A build
that races a renumbering is retried. Balances, payments, access and receipts are
always read fresh. Warm summary uses 5 SQL reads versus 8 for a cold build.
GET APIs do not accept tokens. Public projection omits passports, notes, uploaded
customer files, account/investor IDs, cost and profit. PDFs are owner-published
copies of the existing print form; a changed source hides an unsigned stale PDF.
Unsigned print-source fingerprints include all printed payment rows, so deleting
or editing an actual payment invalidates an older published copy and an old
publication attempt. Seller prepares the fresh PDF with Update contracts.
A signed copy is shown only if its saved customer ID matches this portal customer.
The archived signed PDF is returned byte-for-byte, including a seller signature
that was present in the original PDF. Adding/changing the seller signature later
never rewrites an already signed file. A guarantor signature is available even
before the buyer signs; the latest saved signed file is used.
Receipts use real saved payments, never schedule rows; they do not create payments.
Receipt existence/date/amount/discount are checked again after PDF generation;
a concurrently deleted payment cannot return an obsolete confirmation.

Payment details support up to 10 paymentMethods: id, bank, recipient, type
(card / sbp / account), number and note. All are in the same encrypted box.
Customers choose a bank, then copy only its number or its full details. Selection
is read-only: it never registers a transfer or changes the payment ledger.
Legacy transferNumber/paymentDetails are read without data loss; old API writes
cannot silently replace a multi-bank list. The first method is projected into
legacy fields for older clients.
Global settings apply by default. Per-customer encrypted requisites replace the
entire list for all of that customer's loans, without falling back to common
details. Returning to common deletes the override.
The seller WhatsApp contact remains global. No financial/accounting writes.

Publishing replaces previous unsigned copies. Daily cleanup removes unreferenced
encrypted copies older than a day (up to 200 per pass). Nothing is auto-sent.
Owner WhatsApp button opens a prepared chat after confirmation.

Free tests: npm run test:portal:offline

Production release stores the key at /var/www/env/customer-portal.key and PDFs at
/var/www/env/customer-portal-files (CUSTOMER_PORTAL_KEY_FILE / CUSTOMER_PORTAL_DIRECTORY).
Both are included as separate members alongside uploads in the existing encrypted
nightly uploads archive. Restore those members to their private configured paths.
The backup task uses umask 077 for new local copies.
Install nginx-location.conf inside the HTTPS server block: nginx serves index.html
itself, so the public HTML privacy headers must also be set at the reverse proxy.
