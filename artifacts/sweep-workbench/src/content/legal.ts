/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 * Long-form legal and security-guide copy. Rendered by the /legal and /security pages.
 *
 * NOTE TO THE OWNER: these are templates drafted for a Los Angeles, California
 * publisher. They are not legal advice. Have a California-licensed attorney review
 * them before you publish, and replace "The Puzzle Sweep Workbench Authors" (in
 * lib/btc-core/src/legal.ts) with your legal name or entity.
 */
import { APP_NAME, COPYRIGHT_NOTICE, COPYRIGHT_OWNER, TERMS_VERSION } from "@workspace/btc-core/legal";

export interface ContentSection {
  id: string;
  title: string;
  /** Paragraphs. Lines starting with "- " are bullet points. */
  body: string[];
}

export const LEGAL_SECTIONS: ContentSection[] = [
  {
    id: "copyright",
    title: "1. Copyright notice",
    body: [
      COPYRIGHT_NOTICE,
      `${APP_NAME}, including its source code, user interface, visual design, text, transaction-breakdown descriptions, risk models and documentation, is an original work of authorship owned by ${COPYRIGHT_OWNER} and protected by the United States Copyright Act (17 U.S.C. § 101 et seq.) and international treaties.`,
      "No part of the software may be copied, modified, redistributed, sublicensed, sold, reverse-engineered for the purpose of creating a competing product, or used to create derivative works except as expressly permitted in writing by the copyright owner or by applicable law.",
      "Third-party open-source components (including the @noble and @scure cryptography libraries, React and others) remain the property of their respective authors and are used under their own licenses (MIT and similar). Nothing in these terms restricts your rights under those licenses.",
      "\"Bitcoin\" is used descriptively. This software is not affiliated with, endorsed by or sponsored by the creator of the Bitcoin puzzle transaction, any blockchain data provider, any mining pool, or any exchange.",
    ],
  },
  {
    id: "acceptance",
    title: "2. Acceptance of these terms",
    body: [
      `By accessing or using ${APP_NAME} (the "Software") you agree to these Terms of Use (version ${TERMS_VERSION}). If you do not agree, do not use the Software.`,
      "You must be at least 18 years old and legally able to enter into a binding contract. If you use the Software on behalf of an organization, you represent that you are authorized to bind it.",
    ],
  },
  {
    id: "nature",
    title: "3. What the Software is — and is not",
    body: [
      "The Software is an educational and technical tool that validates Bitcoin private keys, derives addresses, displays public blockchain data, and constructs and signs Bitcoin transactions locally in your browser.",
      "- It is NOT a wallet, custodian, exchange, money transmitter, broker or financial institution.",
      "- The copyright owner never receives, stores or has access to your private keys. Keys are processed only in your device's memory.",
      "- It does not provide financial, investment, legal or tax advice.",
      "- It does not guarantee that any puzzle can be solved, claimed or swept, or that any transaction will be confirmed.",
    ],
  },
  {
    id: "lawful",
    title: "4. Lawful use only",
    body: [
      "You may use the Software only with private keys and funds that you lawfully own or are lawfully entitled to control. The Bitcoin puzzle addresses were deliberately funded by their creator as a public challenge; you are solely responsible for determining whether claiming any particular funds is lawful in your jurisdiction.",
      "You must not use the Software to access, take or interfere with funds belonging to another person, to front-run, or to violate any law, including the federal Computer Fraud and Abuse Act (18 U.S.C. § 1030), California Penal Code § 502, anti-money-laundering laws and sanctions administered by the U.S. Office of Foreign Assets Control.",
    ],
  },
  {
    id: "risk",
    title: "5. Assumption of risk",
    body: [
      "Bitcoin transactions are irreversible. You acknowledge and accept that:",
      "- Funds sent to a wrong, mistyped or uncontrolled address are permanently lost.",
      "- Broadcasting a transaction reveals your public key. For low-bit puzzle keys, automated bots can derive the private key within seconds and steal the funds with a competing transaction, regardless of the fee you pay.",
      "- Private submission to a mining pool reduces but does not eliminate this risk, and depends on a third party the copyright owner does not control.",
      "- Fees, network conditions and third-party data may change at any time. Cross-checking several sources reduces but does not eliminate the chance of incorrect data.",
      "- Software can contain bugs. You are responsible for independently verifying every transaction before you broadcast it.",
      "- Handling private keys on any internet-connected device carries a risk of theft by malware, browser extensions or compromised hardware.",
    ],
  },
  {
    id: "warranty",
    title: "6. Disclaimer of warranties",
    body: [
      "THE SOFTWARE IS PROVIDED \"AS IS\" AND \"AS AVAILABLE\", WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND. TO THE FULLEST EXTENT PERMITTED BY LAW, THE COPYRIGHT OWNER DISCLAIMS ALL WARRANTIES, EXPRESS, IMPLIED OR STATUTORY, INCLUDING ANY IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, ACCURACY AND QUIET ENJOYMENT, AND ANY WARRANTIES ARISING FROM COURSE OF DEALING OR USAGE OF TRADE.",
      "THE COPYRIGHT OWNER DOES NOT WARRANT THAT THE SOFTWARE WILL BE UNINTERRUPTED, ERROR-FREE OR SECURE, THAT DATA FROM THIRD-PARTY SOURCES WILL BE ACCURATE, OR THAT ANY TRANSACTION WILL SUCCEED.",
    ],
  },
  {
    id: "liability",
    title: "7. Limitation of liability",
    body: [
      "TO THE FULLEST EXTENT PERMITTED BY LAW, IN NO EVENT WILL THE COPYRIGHT OWNER, ITS AUTHORS, CONTRIBUTORS, AFFILIATES OR LICENSORS BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF BITCOIN OR OTHER DIGITAL ASSETS, LOSS OF PROFITS, LOSS OF DATA, OR LOSS ARISING FROM THEFT, FRONT-RUNNING, MISDIRECTED TRANSACTIONS OR FEES PAID, HOWEVER CAUSED AND UNDER ANY THEORY OF LIABILITY, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.",
      "THE TOTAL AGGREGATE LIABILITY OF THE COPYRIGHT OWNER FOR ALL CLAIMS RELATING TO THE SOFTWARE WILL NOT EXCEED ONE HUNDRED U.S. DOLLARS (US $100).",
      "Some jurisdictions do not allow certain limitations, so some of the above may not apply to you. Nothing in these terms limits liability that cannot be limited under California law, including liability for fraud or willful injury (California Civil Code § 1668).",
    ],
  },
  {
    id: "release",
    title: "8. California Civil Code § 1542 waiver",
    body: [
      "You release the copyright owner from claims arising from your use of the Software to the extent permitted by law, and you expressly waive the protection of California Civil Code § 1542, which reads:",
      "\"A GENERAL RELEASE DOES NOT EXTEND TO CLAIMS THAT THE CREDITOR OR RELEASING PARTY DOES NOT KNOW OR SUSPECT TO EXIST IN HIS OR HER FAVOR AT THE TIME OF EXECUTING THE RELEASE AND THAT, IF KNOWN BY HIM OR HER, WOULD HAVE MATERIALLY AFFECTED HIS OR HER SETTLEMENT WITH THE DEBTOR OR RELEASED PARTY.\"",
    ],
  },
  {
    id: "indemnity",
    title: "9. Indemnification",
    body: [
      "You agree to defend, indemnify and hold harmless the copyright owner and its authors and contributors from any claims, damages, losses, liabilities, costs and expenses (including reasonable attorneys' fees) arising from your use or misuse of the Software, your violation of these terms, or your violation of any law or the rights of any third party.",
    ],
  },
  {
    id: "privacy",
    title: "10. Privacy",
    body: [
      "Private keys and passphrases are never transmitted to any server. When online mode is on, the Software's server requests public data (addresses, transaction IDs, signed transactions you choose to broadcast) from third-party blockchain providers, which have their own privacy policies.",
      "Your browser stores only three settings locally: offline mode, the auto-wipe timer and your acceptance of these terms. California residents may have additional rights under the California Consumer Privacy Act (CCPA/CPRA); the Software does not sell or share personal information.",
    ],
  },
  {
    id: "law",
    title: "11. Governing law, venue and disputes",
    body: [
      "These terms are governed by the laws of the State of California, without regard to its conflict-of-law rules, and by applicable U.S. federal law.",
      "Any dispute arising from these terms or the Software will be brought exclusively in the state or federal courts located in Los Angeles County, California, and you consent to the personal jurisdiction of those courts. Either party may bring an individual claim in small-claims court where eligible.",
      "To the extent permitted by law, all claims must be brought individually and not as a plaintiff or class member in any purported class or representative proceeding. Any claim must be filed within one (1) year after it arises.",
    ],
  },
  {
    id: "dmca",
    title: "12. Copyright infringement notices (DMCA)",
    body: [
      "If you believe the Software infringes your copyright, send a notice under 17 U.S.C. § 512(c)(3) to the copyright owner identifying the work, the infringing material, your contact information, a good-faith statement and a statement under penalty of perjury that you are authorized to act.",
    ],
  },
  {
    id: "misc",
    title: "13. General",
    body: [
      "If any provision is found unenforceable, it will be enforced to the maximum extent permissible and the remaining provisions will remain in full effect. Failure to enforce a provision is not a waiver. These terms are the entire agreement regarding the Software. The copyright owner may update these terms; the Software will ask you to accept the new version before continuing.",
      "These terms were drafted as a template for a Los Angeles, California publisher and should be reviewed by a licensed California attorney before public release.",
    ],
  },
];

export const SECURITY_GUIDE_SECTIONS: ContentSection[] = [
  {
    id: "frontrun",
    title: "Why a high fee alone will not save a low-bit puzzle",
    body: [
      "A puzzle address only reveals its public key when someone spends from it. The moment your sweep reaches the public mempool, the public key is visible to everyone.",
      "With the public key, the private key can be found with Pollard's kangaroo in roughly 2·√(2^(bits−1)) steps — for a 66–80-bit puzzle that is seconds to minutes on a GPU cluster, far less than the ~10 minutes until the next block.",
      "Bots then broadcast a replacement that spends the same coins to themselves with a higher fee. Most nodes now accept such replacements whether or not your transaction signalled RBF (\"full RBF\"). This is exactly how puzzle #66 was taken in September 2024.",
      "- Bitcoin puzzles up to ~100 bits: treat public broadcast as almost certain loss.",
      "- Larger puzzles: the risk drops sharply; a normal next-block fee is usually enough.",
    ],
  },
  {
    id: "private",
    title: "Recommended: private submission to a mining pool",
    body: [
      "A private submission sends your signed transaction directly to a mining pool, which includes it in a block it mines without ever putting it in the public mempool. MARA Slipstream is one such service.",
      "- Build and sign the transaction here, ideally in Offline mode.",
      "- Copy the raw hex (or download it as a .txt file).",
      "- Submit it through the pool's own website. Read their terms and minimum fee first.",
      "- Wait. The pool can only include it in a block it mines, which may take hours. Do not also broadcast publicly — that defeats the purpose.",
      "Private submission relies on the pool being honest and not leaking your transaction. It reduces risk; it does not remove it.",
    ],
  },
  {
    id: "fees",
    title: "If you choose to outbid the bots",
    body: [
      "The anti-front-running fee presets (×5, ×50, \"Bot war\") put you at the top of the next block, but a bot can always bid more — bots pay with your money, so they can bid up to nearly the whole reward.",
      "- Only use very high fees if you accept that most of the reward may go to the miner.",
      "- \"Allow high fee\" must be ticked for any fee above 2,000 sat/vB or 25% of the funds.",
      "- Enabling RBF lets you raise your own fee later, but it gives no protection against a replacement by someone who also has the key.",
    ],
  },
  {
    id: "offline",
    title: "Air-gapped workflow",
    body: [
      "For the highest safety, never type a valuable private key on a computer connected to the internet.",
      "- On an online computer: open the puzzle's page, look up the coins (UTXOs) and fetch the previous transactions. Note the TXIDs, output indexes, amounts and raw hex.",
      "- Before entering any key on the signing computer: connect, select Online mode and use Download tools for this tab. Wait for Tools loaded, then select Offline mode and physically disconnect. Keep that same tab open; reloads and new tabs require preparation again. This download does not prove an air gap.",
      "- On an offline computer (Offline mode, network disabled): enter the key, enter the coins manually, paste the previous-transaction hex so amounts are hash-verified, then build and sign.",
      "- Copy only the signed hex back to the online computer (QR code, USB stick) and submit it privately.",
    ],
  },
  {
    id: "hygiene",
    title: "Key hygiene",
    body: [
      "- The key lives only in this tab's memory and is wiped after inactivity (15 minutes by default) or when you press Wipe.",
      "- Disable browser extensions you do not trust, or use a fresh browser profile.",
      "- Always send swept funds to a brand-new address from a wallet only you control — never back to the puzzle address or to an address of the same key.",
      "- Verify the receiving address on a second device or by reading it aloud before signing. Clipboard-hijacking malware replaces copied addresses.",
      "- Run the built-in self-test after loading the app; it checks every embedded puzzle key and published test vector.",
    ],
  },
  {
    id: "verification",
    title: "How the data is verified",
    body: [
      "- Private-key derivation is checked by two separate Bitcoin libraries, plus a sign/verify self-test.",
      "- Every coin is checked to be locked to your key. When the previous transaction is provided, its hash must equal the TXID, proving the amount.",
      "- Every signature in the signed transaction is re-verified with independently written signature-hash code, and the outputs are re-parsed byte by byte to prove there are no hidden outputs.",
      "- Online data (balances, coins, raw transactions, fees, block height) is requested from mempool.space, Blockstream, Blockchain.com and BlockCypher. A coin is only offered if at least two sources report it with the same value.",
    ],
  },
];

/** Short bullet list shown in the first-run acceptance dialog */
export const TERMS_SUMMARY: string[] = [
  `${APP_NAME} is an educational tool, not a wallet. Your private key never leaves your browser.`,
  "Bitcoin transactions are irreversible. You alone are responsible for checking every address, amount and fee.",
  "Broadcasting a low-bit puzzle transaction publicly will very likely let bots steal the funds, whatever fee you pay.",
  "Use the Software only with keys and funds you are lawfully entitled to control.",
  "The Software is provided \"as is\", without warranty; liability is limited to US $100 to the extent permitted by law.",
  "These terms are governed by California law, with exclusive venue in Los Angeles County.",
];
