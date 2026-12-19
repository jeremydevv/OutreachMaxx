import React from 'react'
import { repo } from '../shared/site.js'
export const policies = (operator = "OutreachMaxx") => ({
  privacy: {
    title: 'Privacy policy',
    body: (
      <>
        <p>
          This policy explains how {operator} ("we," "us") handles
          information when you visit outreachmaxx.org or use the OutreachMaxx desktop app. Questions
          and privacy requests can be sent to{' '}
          <a href="mailto:support@outreachmaxx.org">support@outreachmaxx.org</a>.
        </p>
        <h2>1. Information you choose to use</h2>
        <p>
          The desktop app can process your profile, résumé and other imported documents, extracted
          context facts, research interests, public professor profiles, contact details, notes,
          drafts, messages, and outreach history. Connecting an email or AI account also provides
          account identifiers and authorization credentials. You choose which services to connect
          and which documents to import.
        </p>
        <h2>2. Gmail and Outlook permissions</h2>
        <p>
          Connecting Gmail in the desktop app requests basic identity information, read access, and
          permission to send email. Read access supports mailbox synchronization and showing
          correspondence in your workspace. Send access lets you send a message after reviewing it.
          Gmail read permission can technically cover your mailbox, even when the app synchronizes a
          narrower date range. Connecting Outlook similarly requests profile, mail read, mail send,
          and offline access for connection renewal. We do not ask for your email password.
        </p>
        <p>
          OAuth authorization takes place with Google or Microsoft. Access and refresh tokens allow
          the app to perform the permitted actions and renew access. With the built-in Gmail connection, our account service briefly processes the authorization code,
          verification value and mailbox tokens over HTTPS to exchange and refresh them with Google.
          We do not log or store these values on our servers. The desktop app keeps tokens encrypted
          on your device. Outlook and custom Gmail registrations exchange tokens directly with the
          provider. Our account service does not receive mailbox contents.
        </p>
        <h2>3. How information is used</h2>
        <p>
          Information supports your document context, professor discovery and matching, email
          drafting, correspondence display, and outreach tracking. Sending a message transmits its
          recipients, content, and any included information to your connected email provider.
          Research searches contact external directory services and university websites and can
          disclose search terms and ordinary network information.
        </p>
        <p>
          Where available, the optional shared directory lets signed-in members search and
          contribute public faculty profiles. A search sends your query to the directory. Sharing
          requires a separate review of the name, work email, position, institution and university
          URL. The service checks the public page and may include the research topics published
          there. New listings require an independent review before other members can find them.
          Cloudflare R2 stores the submitted record. D1 stores keyed identifiers for search,
          deduplication, contribution management and usage limits. The directory does not receive
          private notes, messages or attachments. Profiles expire from search after 30 days unless
          verified again. Withdraw your contribution in Settings. Other members may have shared or
          saved the same profile. To correct or remove a listing, contact support@outreachmaxx.org.
        </p>
        <p>
          Sharing uses a directory-specific signing key on your device. The service receives its
          public key and a one-time signature. It can recognize the same key across accounts to
          prevent abuse. It does not collect your hardware serial number. We keep a keyed device
          association for 180 days after use and rejection reasons for seven days. Short-lived usage
          counters include a keyed network identifier. Repeated rejections can temporarily pause
          sharing. Expired data is cleared during directory activity. Contact support to review a
          restriction or replace a lost signing key.
        </p>
        <h2>4. AI processing and external services</h2>
        <p>
          You can write emails yourself or choose a drafting provider. Spaces sorts replies on
          your device. When you request help with a draft, the app may send selected profile
          details, search terms, contact information and relevant message text to your chosen
          provider. A local workspace can still use a cloud provider.
        </p>
        <p>
          ChatGPT and the OpenAI API use separate connections. Claude uses an Anthropic API key.
          API providers may charge for usage. OpenRouter shares your request with the selected
          model host and requires users to be at least 18. Each service processes requests under
          its own terms, privacy policy and account settings.
        </p>
        <p>
          On supported devices, local models process drafts on the device. Downloading a model
          contacts its distributor. Sending email and searching public sources still use external
          services.
        </p>
        <p>
          Career searches may also request public job boards and employer websites. Checking a
          profile or photo contacts its source website.
        </p>
        <p>
          Email is processed by Google or Microsoft. Research may use OpenAlex, Crossref, ROR,
          ORCID, and public university pages. GitHub hosts the project and release resources.
          Cloudflare hosts this website and its S3-compatible R2 download storage. These providers
          may process data in countries other than your own under their policies. This website has
          no advertising pixels, optional analytics, or marketing cookies added by us. Optional
          account sign-in uses Google to verify your identity and sets essential authentication
          cookies.
        </p>
        <h2>5. Google user data and Limited Use</h2>
        <p>
          Our use of information received from Google APIs follows the Google API Services User Data
          Policy, including its Limited Use requirements. Google user data is used to provide and
          improve the user-facing email and outreach features you request. We do not sell it, use it
          for advertising, or use it to train or improve generalized AI or machine learning models.
          We do not permit human access to Google user data except with your affirmative agreement
          for specific information, for necessary security purposes, as required by law, or as
          otherwise permitted by the Limited Use policy. Transfers occur only as permitted by that
          policy, including when necessary to provide a feature you request, such as an AI-assisted
          reply. We do not send your OAuth tokens to an AI provider.
        </p>
        <h2>6. Storage and security</h2>
        <p>
          If you create an OutreachMaxx account, we store your Google account identifier, verified
          email address, display name, account creation time, and active session records in
          Cloudflare D1. Google account sign-in requests only basic identity information. Gmail
          permissions are requested separately. Browser sessions expire after seven days and desktop
          sessions after thirty days. One-time device requests expire after five minutes. To resume
          pairing after Google sign-in, the browser temporarily keeps the request identifier in this
          tab’s session storage. It expires with the request. Sign out to revoke the current
          session. Contact support@outreachmaxx.org to request deletion of your account record.
          Mailbox tokens are stored on your device. AI provider tokens remain on your device. Research records stay local unless
          you choose to share them or use an external service.
        </p>
        <p>
          The desktop workspace lives on your computer. The app uses your operating system’s
          credential store to protect the key that encrypts saved credentials and workspace records.
          Security features depend on your system and its configuration. Your device,
          backups, and connected providers also affect security. No storage or transmission method
          is guaranteed secure.
        </p>
        <p>
          Cloudflare and storage providers process network requests needed to serve the website and
          downloads, such as IP addresses, timestamps, requested paths, and user-agent information.
          Provider logging and retention depend on the hosting configuration and provider policies.
          Messages you email to our contact address are retained as needed to answer you, resolve
          issues, and meet legal obligations. Do not send passwords, access tokens, or full mailbox
          exports with support requests.
        </p>
        <h2>7. Retention, revocation, and deletion</h2>
        <p>
          Local workspace records remain on your device until you remove them. Disconnecting an
          email account removes its saved connection credential from the app, but may preserve
          historical workspace records. It does not delete mail from Google or Microsoft. Revoke
          Google access at{' '}
          <a href="https://myaccount.google.com/connections">Google Account connections</a> or
          revoke Microsoft access in the relevant personal or organization account permissions
          settings. Revocation stops future access but does not erase previously stored local
          records.
        </p>
        <p>
          For complete local removal, quit the app and remove its application data and any backups
          you control; contact us for help locating the correct folder. Uninstalling the app alone
          may leave application data. Data already transmitted to an email or AI provider remains
          subject to that provider's retention and deletion controls. Contact us to request access,
          correction, or deletion of information we hold directly, such as support correspondence.
          We may need to verify your request and retain limited information where required by law.
        </p>
        <h2>8. Your rights and choices</h2>
        <p>
          Depending on your location, you may have rights to access, correct, delete, export,
          restrict, or object to processing of personal information, withdraw consent, or complain
          to your local data protection authority. We process information to provide requested
          functionality, based on your consent where required, and for legitimate security and
          support purposes. We do not sell personal information or share it for cross-context
          behavioral advertising. Email{' '}
          <a href="mailto:support@outreachmaxx.org">support@outreachmaxx.org</a> to exercise
          applicable rights. We will respond within the time required by applicable law.
        </p>
        <h2>9. Young users</h2>
        <p>
          The app is not directed to children under 13. Users under the age of majority should use
          it with a parent or guardian's permission and comply with the minimum ages and account
          rules of connected providers. If you believe we directly received personal information
          from a child under 13 without appropriate consent, contact us so we can address it.
        </p>
        <h2>10. Changes and contact</h2>
        <p>
          We may update this policy as functionality or practices change. The effective date will
          identify the current version. Material changes will be communicated through the website or
          app where appropriate. Privacy contact:{' '}
          <a href="mailto:support@outreachmaxx.org">support@outreachmaxx.org</a>.
        </p>
      </>
    )
  },
  terms: {
    title: 'Terms of service',
    body: (
      <>
        <p>
          These terms govern your use of outreachmaxx.org and the OutreachMaxx desktop app, operated
          by {operator} ("we," "us"). By using them, you agree to these terms. If you do not
          agree, do not use the service. For questions, contact{' '}
          <a href="mailto:support@outreachmaxx.org">support@outreachmaxx.org</a>.
        </p>
        <h2>1. What OutreachMaxx does</h2>
        <p>
          OutreachMaxx helps organize research outreach: document context, professor discovery,
          AI-assisted drafts, connected email, and correspondence tracking.
          Features, platform support, and availability may change. It does not guarantee contact
          accuracy, a response, admission, employment, research placement, or any other outcome.
        </p>
        <h2>2. Eligibility and accounts</h2>
        <p>
          You must be at least 13 and meet any higher minimum age required by applicable law and
          connected providers. If you are under the age of majority, obtain a parent or guardian's
          permission. Connect only accounts you own or are authorized to use. Protect your computer,
          account access, and authorization credentials. Your relationship with Google, Microsoft,
          OpenAI, GitHub, and other providers is also governed by their own terms.
        </p>
        <h2>3. Your content and your responsibility</h2>
        <p>
          You retain your rights in the content you supply. You authorize processing and
          transmission of that content only as needed to provide the features you use, as described
          in the <a href="/privacy">privacy policy</a>. Make sure you have the rights and
          permissions required to import documents, process correspondence, and share information
          with connected services.
        </p>
        <p>
          Review the recipient, claims, source links, subject, and body before sending every
          message. AI can invent or misinterpret facts. Directory listings and institutional pages
          can be outdated. Verify qualifications, research fit, eligibility, and contact details
          yourself. You are responsible for messages you authorize and for compliance with
          applicable email, privacy, and anti-spam rules.
        </p>
        <h2>4. Acceptable use</h2>
        <p>
          Do not use OutreachMaxx for spam, unsolicited bulk campaigns, harassment, impersonation,
          misleading claims, fraud, unlawful discrimination, or unlawful collection of personal
          information. Do not bypass provider limits, access controls, or security protections.
          Respect opt-outs, intellectual property, website restrictions, and recipients'
          preferences. Do not submit confidential or sensitive information without appropriate
          authority.
        </p>
        <h2>5. Software and third-party services</h2>
        <p>
          We grant permission to use the distributed app for its intended purpose, subject to these
          terms and any license accompanying the software. The project is hosted on <a href={repo}>GitHub</a>.
          These terms do not grant a separate license to reuse its source code.
          Third-party components retain their respective licenses. Connected
          providers may change APIs, revoke authorization, impose usage limits, or charge you
          separately. We do not guarantee their availability or waive their charges.
        </p>
        <h2>6. Downloads, updates and backups</h2>
        <p>
          Installers may lack a verified publisher signature or notarization. Install only from
          trusted distribution links. Features and storage support may differ by platform. Keep
          backups of important information. Updates may change features or compatibility. Local data
          can be lost through device failure, removal of application data, or software errors.
        </p>
        <h2>7. Availability and ending use</h2>
        <p>
          You can stop using the website or app at any time, revoke connected accounts, and remove
          local data. We may modify or discontinue distribution or features and may restrict access
          to services we operate when needed to address abuse, security, legal obligations, or
          violations of these terms. Some downloaded functionality may continue locally. Ending use
          does not automatically erase provider-held information or local backups.
        </p>
        <h2>8. Disclaimers</h2>
        <p>
          To the extent permitted by law, the website and app are provided "as is" and "as
          available," without warranties of merchantability, fitness for a particular purpose,
          noninfringement, accuracy, or uninterrupted operation. Nothing in these terms excludes
          mandatory consumer guarantees or rights that cannot legally be waived.
        </p>
        <h2>9. Limits of liability</h2>
        <p>
          To the extent permitted by law, we are not liable for indirect, incidental, special,
          consequential, or punitive losses, including lost opportunities, profits, or data, arising
          from use of the service. Our total liability for a claim is limited to the amount you paid
          us for the service in the twelve months before the event giving rise to the claim. These
          limitations do not apply where prohibited by law, including liability that cannot legally
          be excluded or limited.
        </p>
        <h2>10. Disputes and updates</h2>
        <p>
          Contact <a href="mailto:support@outreachmaxx.org">support@outreachmaxx.org</a> first so we
          can try to resolve a concern. These terms do not require mandatory arbitration or remove
          any nonwaivable right to use a court or consumer protection process. Applicable mandatory
          law remains in effect. We may update these terms and identify the current version by its
          effective date. Continued use after the updated terms take effect means you accept them,
          subject to any notice or consent required by law.
        </p>
      </>
    )
  }
})
