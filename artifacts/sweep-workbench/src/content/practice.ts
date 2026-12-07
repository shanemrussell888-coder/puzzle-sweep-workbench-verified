/*
 * Learning content for the Practice section. Plain language first, technical detail second.
 * Keep the wording accurate: beginners will take these explanations literally.
 */

export interface StepLesson {
  /** Matches the step id in the sweep builder */
  id: string;
  n: number;
  title: string;
  summary: string;
  detail: string[];
  tryThis?: string;
}

export const STEP_LESSONS: StepLesson[] = [
  {
    id: "key", n: 1, title: "Signing key",
    summary: "Load the private key that controls the coins.",
    detail: [
      "A private key is a secret number. Whoever knows it can spend the coins held at the addresses made from it, so the key is the only thing that matters.",
      "The same number can be written in many ways (WIF, hex, decimal, binary and others). They are different spellings of one number, like writing \"twelve\", \"12\" and \"XII\". The app decodes whichever spelling you give it and checks it carefully.",
      "Your key stays in this browser tab only. It is never sent to the server, and it is wiped automatically after a period of inactivity.",
    ],
    tryThis: "Load key #9 (BIP38). Notice that it needs the passphrase \"practice\" before the app can turn it back into the real key.",
  },
  {
    id: "inputs", n: 2, title: "Inputs to spend",
    summary: "Choose which coins (UTXOs) the transaction will spend.",
    detail: [
      "Bitcoin does not keep account balances. Your \"balance\" is a pile of separate coins, each created by an earlier transaction. Each coin is called a UTXO (unspent transaction output).",
      "A coin is identified by the TXID of the transaction that created it, plus its position in that transaction's list of outputs (called the vout, counting from 0).",
      "To spend a coin you also need its scriptPubKey: the lock written on it. The app checks that your key can open that lock before letting you continue.",
      "In real use these coins come from the blockchain. In practice they are made up, which is why practice transactions can never be accepted by the network.",
    ],
    tryThis: "Load key #10. It has two coins, so the finished transaction will have two inputs and two signatures.",
  },
  {
    id: "outputs", n: 3, title: "Where the coins go",
    summary: "Enter the receiving address. \"Sweep\" sends everything minus the fee.",
    detail: [
      "An output is a new coin created by your transaction, locked to the receiving address.",
      "Sweep everything spends all chosen coins into one output. The fee is taken out of that amount automatically. This is what you do when moving coins from a key that might no longer be secret.",
      "Send amount + change pays a set amount, and the rest comes back to you as a second output called change. Any leftover you don't send as change is paid to miners as the fee, so always check the change address.",
      "The app refuses or warns about bad destinations: invalid addresses, sending back to the same exposed address, or sending to another puzzle address that anyone could take.",
    ],
    tryThis: "Switch to \"Send amount + change\", send half, and see a second (change) output appear after signing.",
  },
  {
    id: "fee", n: 4, title: "Fee & policy",
    summary: "Set how much to pay miners. A higher fee rate gets confirmed sooner.",
    detail: [
      "Miners choose which transactions go into the next block, and they pick the ones paying most per unit of space first. That is why fees are set as a rate: satoshis per virtual byte (sat/vB).",
      "Total fee = fee rate × the transaction's size in vbytes. Two inputs make a bigger transaction, so the same rate costs more.",
      "RBF (Replace-By-Fee) lets you send an updated version of the same transaction later with a higher fee if it gets stuck.",
      "Locktime is set to the current block height. This is a standard anti \"fee sniping\" measure. It also means the transaction can't be mined before that block, which has already happened.",
      "The high-fee guard stops you from accidentally paying a huge fee (for example, typing 500 instead of 5).",
    ],
    tryThis: "Try a fee rate of 1, then 50, and compare the total fee shown after signing.",
  },
  {
    id: "risk", n: 5, title: "Front-running risk",
    summary: "Understand why puzzle keys with small bit sizes are dangerous to spend from.",
    detail: [
      "When you spend from a legacy address, your public key is revealed to everyone while the transaction waits to be confirmed.",
      "For small puzzle keys (roughly 70 bits and under), a public key lets attackers find the private key in seconds to minutes. They can then send a competing transaction with a higher fee and take the coins first. This is front-running.",
      "That is why the app suggests submitting real puzzle sweeps privately to a mining pool rather than publicly. Practice key #10 is shaped like a 71-bit puzzle key so you can see this warning.",
    ],
  },
  {
    id: "sign", n: 6, title: "Review & sign",
    summary: "Build the transaction, sign it with your key, and check every part.",
    detail: [
      "Signing creates a digital signature: proof that the holder of the private key approved exactly this transaction. Changing a single byte afterwards makes the signature invalid.",
      "After signing, the app re-reads the finished transaction with separate code and checks the signatures, amounts, fee and addresses again. Only if everything passes does it say \"Signed and verified\".",
      "The raw transaction is the finished transaction written as hexadecimal text. This is what gets broadcast. The labelled view shows what every group of bytes means.",
    ],
    tryThis: "Click any coloured section of the labelled raw transaction and compare it with the glossary below.",
  },
  {
    id: "broadcast", n: 7, title: "Check (instead of broadcast)",
    summary: "Practice transactions can't be broadcast. Open them in the Decoder instead.",
    detail: [
      "Broadcasting means sending the raw transaction to the Bitcoin network so miners can include it in a block. For real sweeps this is the final, irreversible step.",
      "In practice mode broadcasting is switched off. Even if you copied the hex elsewhere, every node would reject it because its input coins don't exist.",
      "\"Open in Decoder\" loads your transaction into the separate decoder page, which reads it back from scratch. That is a good habit: always check a transaction independently before sending it.",
    ],
  },
];

export interface GlossaryTerm {
  term: string;
  aka?: string;
  plain: string;
  technical?: string;
}

export interface GlossaryGroup {
  title: string;
  terms: GlossaryTerm[];
}

export const GLOSSARY: GlossaryGroup[] = [
  {
    title: "Keys and formats",
    terms: [
      { term: "Private key", plain: "A secret 256-bit number. Anyone who knows it can spend the coins it controls. Never share a real one.", technical: "Any integer from 1 up to (but not including) the secp256k1 curve order n ≈ 1.158 × 10^77." },
      { term: "Public key", plain: "A number calculated from the private key that can be shown to others. It proves signatures are genuine but can't be turned back into the private key, except when the private key is very small, as with puzzle keys.", technical: "The point k·G on the secp256k1 elliptic curve. 33 bytes when compressed (02/03 + x), 65 bytes uncompressed (04 + x + y)." },
      { term: "Compressed / uncompressed", plain: "Two ways of writing the same public key, one short and one long. They produce different addresses, so the app checks both.", technical: "Older wallets (before about 2012) used uncompressed keys. WIF keys starting with 5 are uncompressed; K or L are compressed." },
      { term: "WIF", aka: "Wallet Import Format", plain: "The most common way to write a private key. A 51–52 character string starting with 5, K or L, with a built-in typo check.", technical: "Base58Check of 0x80 + 32 key bytes (+ 0x01 if compressed) + 4-byte checksum." },
      { term: "Hex", aka: "hexadecimal", plain: "Numbers written with 16 symbols (0–9 and a–f). A full private key is 64 hex characters.", technical: "Each hex character is 4 bits; two characters make one byte." },
      { term: "Decimal and binary", plain: "The same key written as an ordinary number (decimal) or as 1s and 0s (binary). Puzzle keys are often discussed this way because their size in bits is the challenge." },
      { term: "Base64", plain: "A way of writing raw bytes as text using letters, digits, + and /. A private key is 44 characters ending in =." },
      { term: "Mini key", aka: "Casascius", plain: "A short 22–30 character code starting with S, used on physical Bitcoin coins. The real key is the SHA-256 hash of the code.", technical: "Valid only if SHA-256(code + \"?\") starts with a zero byte, which catches typos." },
      { term: "BIP38", plain: "A password-protected private key starting with 6P. It is useless without its passphrase.", technical: "Encrypted with scrypt and AES-256; the 4-byte address hash proves the passphrase was correct." },
      { term: "Bits / bit length", plain: "How big the key number is. Puzzle #N uses a key of N bits, so higher puzzles are exponentially harder to find. Each extra bit doubles the search." },
      { term: "Checksum", plain: "A few extra characters calculated from the rest. If you mistype one character, the checksum stops matching and the app tells you." },
    ],
  },
  {
    title: "Addresses",
    terms: [
      { term: "Address", plain: "A shareable code that coins are sent to, made from the public key. One private key gives you several address types." },
      { term: "Legacy (P2PKH)", aka: "starts with 1", plain: "The original address type. All puzzle addresses are this type. Spending reveals the public key.", technical: "Pay-to-Public-Key-Hash: coins locked to HASH160(public key)." },
      { term: "Nested SegWit (P2SH-P2WPKH)", aka: "starts with 3", plain: "A compatibility wrapper that lets older wallets send to SegWit." },
      { term: "Native SegWit (P2WPKH)", aka: "starts with bc1q", plain: "The modern standard. Signatures are stored separately (the \"witness\"), so fees are lower." },
      { term: "Taproot (P2TR)", aka: "starts with bc1p", plain: "The newest type, signed with Schnorr signatures instead of ECDSA. Smaller and more private." },
      { term: "HASH160", plain: "A fingerprint of the public key used inside legacy and SegWit addresses.", technical: "RIPEMD-160(SHA-256(data)), giving 20 bytes." },
    ],
  },
  {
    title: "Transactions",
    terms: [
      { term: "Transaction", plain: "A signed message that spends existing coins and creates new ones. Once confirmed it can't be undone." },
      { term: "UTXO", aka: "unspent transaction output, \"coin\"", plain: "One spendable coin. Your balance is the total of all your UTXOs. A coin is always spent in full; anything not sent goes back as change or to the fee." },
      { term: "Input", plain: "A coin being spent, listed in the transaction with a signature proving you may spend it." },
      { term: "Output", plain: "A new coin created by the transaction: an amount plus the lock (address) it is sent to." },
      { term: "Change", plain: "The part of your coins you send back to yourself when you don't spend everything." },
      { term: "TXID", aka: "transaction ID", plain: "The unique ID of a transaction: 64 hex characters you can look up on a block explorer.", technical: "Double SHA-256 of the transaction without witness data, shown byte-reversed." },
      { term: "wTXID", plain: "Like the TXID, but including the witness (signature) data of SegWit transactions." },
      { term: "vout", plain: "Which output of a transaction you mean, counting from 0." },
      { term: "scriptPubKey", aka: "locking script", plain: "The \"lock\" on a coin: the conditions that must be met to spend it, usually \"show a valid signature for this key\"." },
      { term: "scriptSig / witness", aka: "unlocking data", plain: "The \"key\" that opens the lock: the signature and public key. Legacy inputs put it in the scriptSig; SegWit and Taproot put it in the witness." },
      { term: "Signature", plain: "Proof, made with the private key, that the owner approved exactly this transaction. It does not reveal the private key." },
      { term: "ECDSA and Schnorr", plain: "The two signature methods Bitcoin uses. Legacy and SegWit use ECDSA (values called r and s); Taproot uses Schnorr (64 bytes)." },
      { term: "Sighash", plain: "A setting that says which parts of the transaction the signature covers. SIGHASH_ALL (the normal one) covers everything." },
      { term: "Sequence", plain: "A per-input number. Setting it just below the maximum turns on RBF." },
      { term: "Raw transaction", aka: "raw hex", plain: "The complete transaction written as hexadecimal. This is exactly what gets broadcast." },
    ],
  },
  {
    title: "Fees and the network",
    terms: [
      { term: "Satoshi (sat)", plain: "The smallest unit of bitcoin. 1 BTC = 100,000,000 sats." },
      { term: "vByte (vB) and weight", plain: "How much block space a transaction uses. Witness data counts as a quarter, which is why SegWit is cheaper.", technical: "vsize = weight ÷ 4, rounded up. Weight = base size × 3 + total size." },
      { term: "Fee rate (sat/vB)", plain: "How much you pay per vbyte. Miners pick the highest fee rates first." },
      { term: "Mempool", plain: "The waiting room of transactions that have been broadcast but not yet put in a block." },
      { term: "Block / block height", plain: "A block is a batch of confirmed transactions, added about every 10 minutes. Height is the block's number in the chain." },
      { term: "Confirmation", plain: "Your transaction is in a block. Each later block adds another confirmation and makes reversal less likely." },
      { term: "Broadcast", plain: "Sending a signed transaction to the network. For real coins this is the irreversible step." },
      { term: "RBF", aka: "Replace-By-Fee", plain: "Lets you replace a stuck, unconfirmed transaction with one paying a higher fee." },
      { term: "Locktime", plain: "The earliest block (or time) at which the transaction may be confirmed. Setting it to the current height is normal and harmless." },
      { term: "Dust", plain: "An output so small it costs more in fees to spend than it is worth. Nodes refuse to relay outputs below the dust limit." },
      { term: "Front-running", plain: "Someone sees your pending transaction, works out your key from the public key it reveals, and sends their own higher-fee transaction to take the coins first. A real danger for small puzzle keys." },
      { term: "Private pool submission", plain: "Sending your transaction directly to a mining pool instead of the public mempool, so attackers don't see it before it is mined." },
    ],
  },
];

export const COMMON_MISTAKES: { title: string; body: string }[] = [
  { title: "Sending to the wrong address", body: "Bitcoin transactions can't be reversed. Always paste addresses (don't type them) and check the first and last few characters." },
  { title: "Forgetting change", body: "In \"Send amount\" mode, any leftover without a change address goes to miners as fee. The app warns you, but read the outputs list before signing." },
  { title: "Fee too low", body: "A transaction with a very low fee rate can sit in the mempool for days. For puzzle sweeps, a fast confirmation matters more than saving a few sats." },
  { title: "Wrong key format or compression", body: "The same key gives different addresses when compressed vs uncompressed. If the expected address doesn't appear, check the format the app detected." },
  { title: "Broadcasting a puzzle sweep publicly", body: "For low-bit puzzle keys, a public broadcast reveals the public key and invites front-running. Use private pool submission." },
  { title: "Pasting a real key on a shared or online computer", body: "For real funds, use a trusted machine, ideally with the app's Offline mode turned on. Practice keys are safe anywhere because they are public." },
];

export const FAQ: { q: string; a: string }[] = [
  { q: "Are the practice keys real?", a: "They are real, valid private keys, but they are public (written in this app's code), so anyone could use them. The coins attached to them are made up and don't exist on the blockchain." },
  { q: "Could a practice transaction ever be broadcast by accident?", a: "No. Broadcast is switched off in practice mode, and the main Build Sweep page also refuses to broadcast if a practice key or practice coin is involved. Even outside the app, nodes would reject it because its input coins don't exist." },
  { q: "Why does the signed transaction change every time I rebuild?", a: "Taproot (Schnorr) signatures use fresh random data each time, so key #6 gives different bytes on every rebuild. The others use deterministic ECDSA signatures (RFC 6979) and give the same signature for the same transaction." },
  { q: "Why is the TXID shown \"backwards\" compared to the raw bytes?", a: "By convention TXIDs are displayed byte-reversed. Inside the raw transaction, an input's TXID appears in the opposite byte order to how block explorers show it." },
  { q: "What should I practise before handling a real key?", a: "Load at least one key of each format, build one sweep and one send with change, open each result in the Decoder, and read through the front-running section until the risk is clear." },
];
