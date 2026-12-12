/*
 * Puzzle Sweep Workbench — Private Key Hunting Guide & Tutorials
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 */
import type { ContentSection } from "./legal";

export interface AlgorithmRow {
  method: string;
  targetNeeded: string;
  complexity: string;
  memory: string;
  bestFor: string;
  tools: string;
}

export interface CommandStep {
  title: string;
  summary: string;
  command?: string;
  fileContent?: { filename: string; content: string };
  notes: string[];
}

export interface DpGuidanceRow {
  bits: string;
  expectedOps: string;
  suggestedDp: string;
  why: string;
}

export const ALGORITHM_COMPARISON: AlgorithmRow[] = [
  {
    method: "Brute-force / Range Scan",
    targetNeeded: "Address or HASH160 only",
    complexity: "O(N) — checks every key in range",
    memory: "Very low (< 100 MB)",
    bestFor: "Unsolved puzzles with no exposed pubkey (e.g. #71, #72, #73, #74)",
    tools: "cuBitCrack, KeyHunt (-m address / rmd160), VanitySearch, BitCrackRandomiser",
  },
  {
    method: "Pollard's Kangaroo (ECDLP)",
    targetNeeded: "Exposed compressed public key",
    complexity: "O(√N) — ~2.08 × √(range)",
    memory: "Low to Moderate (DP table in RAM/disk)",
    bestFor: "High-bit puzzles with exposed pubkey (#135, #140, #145, #150, #155, #160)",
    tools: "JeanLucPons/Kangaroo, RCKangaroo (GPU), Etarkangaroo",
  },
  {
    method: "Baby-Step Giant-Step (BSGS)",
    targetNeeded: "Exposed compressed public key or XPOINT",
    complexity: "O(√N) — deterministic sub-range coverage",
    memory: "High RAM (scales with -k factor, 4 GB to 256+ GB)",
    bestFor: "CPU / high-RAM servers scanning pubkey or XPOINT targets",
    tools: "KeyHunt (-m bsgs), KeyHunt (-m xpoint)",
  },
];

export const DP_GUIDANCE: DpGuidanceRow[] = [
  {
    bits: "35–45 bits (test puzzles like #40)",
    expectedOps: "~2^20 to 2^23 ops",
    suggestedDp: "-d 10 to -d 14",
    why: "Solves in milliseconds to seconds; keeps distinguished points small enough to collide immediately.",
  },
  {
    bits: "60–75 bits (solved pubkey tests like #65, #70)",
    expectedOps: "~2^31 to 2^38 ops",
    suggestedDp: "-d 14 to -d 18",
    why: "Fast single-GPU test range; verifies your CUDA build and workfile saving before long runs.",
  },
  {
    bits: "120–130 bits (historical #120, #125, #130)",
    expectedOps: "~2^61 to 2^66 ops",
    suggestedDp: "-d 24 to -d 28",
    why: "Balances workfile size against extra dead-kangaroo overhead across multi-GPU clusters.",
  },
  {
    bits: "135+ bits (unsolved #135, #140, …)",
    expectedOps: "~2^68.5+ ops",
    suggestedDp: "-d 28 to -d 32",
    why: "Essential for multi-month distributed runs so DP storage stays manageable (gigabytes instead of terabytes).",
  },
];

export const KEYHUNT_STEPS: CommandStep[] = [
  {
    title: "1. Build KeyHunt from source (Linux / WSL2)",
    summary: "KeyHunt (albertobsd/keyhunt) is a fast C/C++ CPU solver supporting BSGS, address, RMD160, and XPOINT modes.",
    command: `sudo apt update && sudo apt install -y build-essential git libgmp-dev libssl-dev
git clone https://github.com/albertobsd/keyhunt.git
cd keyhunt
make`,
    notes: [
      "On Apple Silicon or ARM64 Linux, use `make` with default flags; on modern x86-64 CPUs, KeyHunt automatically uses fast 64-bit limbs.",
      "Always build from the official repository source and inspect the code before running it on any machine that ever touches real wallets.",
    ],
  },
  {
    title: "2. Sanity-test with solved Puzzle #40 (BSGS mode)",
    summary: "Before pointing KeyHunt at an unsolved puzzle, verify your build against a small solved puzzle with an exposed public key.",
    fileContent: {
      filename: "p40_pub.txt",
      content: "03a2efa402fd5268400c77c20e574ba86409ededee7c4020e4b9f0edbee53de0d4",
    },
    command: `./keyhunt -m bsgs -f p40_pub.txt -b 40 -t 4 -k 64 -q`,
    notes: [
      "`-m bsgs` selects Baby-Step Giant-Step (requires a public key file, not an address).",
      "`-b 40` sets the exact 40-bit puzzle range (`8000000000` to `ffffffffff`).",
      "`-t 4` sets the number of CPU threads; `-k 64` controls the lookup table RAM multiplier.",
      "Puzzle #40 should solve in under a second and write the private key to `KEYFOUNDKEYFOUND.txt`.",
    ],
  },
  {
    title: "3. Running BSGS on an exposed-pubkey puzzle (e.g. Puzzle #135)",
    summary: "For large exposed-pubkey puzzles, use random sub-range hopping (`-R`), a larger `-k` factor for your available RAM, and an explicit hex range (`-r`).",
    fileContent: {
      filename: "p135_pub.txt",
      content: "02145d2611c823a396ef6712ce0f712f09b9b4f3135e3e0aa3230fb9b6d08d1e16",
    },
    command: `./keyhunt -m bsgs -f p135_pub.txt -r 4000000000000000000000000000000000:7fffffffffffffffffffffffffffffffff -n 0x100000000000 -k 512 -t 16 -R -s 10`,
    notes: [
      "`-r start:end` sets an exact hex keyspace without leading `0x`.",
      "`-n 0x100000000000` sets the sub-range size scanned per random jump.",
      "`-k 512` increases BSGS table memory for higher keys/sec; reduce `-k` if you see out-of-memory kills, or increase it on 64–256 GB RAM servers.",
      "`-R` picks random starting offsets inside `-r`; `-s 10` prints speed stats every 10 seconds.",
    ],
  },
  {
    title: "4. Address / RMD160 mode for Hash160-only puzzles (e.g. Puzzle #71)",
    summary: "When only a `1…` address is known (no exposed public key), BSGS and Kangaroo cannot run. KeyHunt's `address` or `rmd160` mode scans keys sequentially or randomly.",
    fileContent: {
      filename: "p71_addr.txt",
      content: "1PWo3JeB9jrGwfHDNpdGK54CRas7fsVzXU",
    },
    command: `./keyhunt -m address -f p71_addr.txt -r 400000000000000000:7fffffffffffffffff -t 16 -R -s 10`,
    notes: [
      "CPU brute-forcing a 71-bit keyspace (`2^70` keys) is far slower than GPU tools like cuBitCrack — use KeyHunt `-m address` mainly for learning, narrow custom ranges, or multi-target lists.",
      "To convert a compressed/uncompressed public key into a 32-byte XPOINT for `-m xpoint`, use this workbench's Key Converter Tool → XPOINT tab.",
    ],
  },
];

export const KANGAROO_STEPS: CommandStep[] = [
  {
    title: "1. Build JeanLucPons/Kangaroo with CUDA (GPU)",
    summary: "Pollard's Kangaroo is the standard GPU solver for exposed-pubkey Bitcoin puzzles (#120, #125, #130, #135, …). It needs an NVIDIA GPU (CUDA) or can run on CPU for small tests.",
    command: `sudo apt update && sudo apt install -y build-essential git
git clone https://github.com/JeanLucPons/Kangaroo.git
cd Kangaroo
# Check your GPU compute capability (e.g. RTX 3090 = 86, RTX 4090 = 89, A100 = 80)
make gpu=1 CCAP=89 all`,
    notes: [
      "For CPU-only testing without CUDA, run `make all` (omit `gpu=1`).",
      "Set `CCAP` to match your NVIDIA GPU architecture (75 = RTX 20xx/T4, 80 = A100, 86 = RTX 30xx, 89 = RTX 40xx, 90 = H100).",
      "For newer RTX 40xx/50xx hardware, community forks such as RCKangaroo offer higher MKey/s throughput using the same Pollard's Kangaroo math.",
    ],
  },
  {
    title: "2. Create the Kangaroo input file (`in.txt`)",
    summary: "Kangaroo takes a plain 3-line text file: start of hex range, end of hex range, and one or more compressed public keys (66 hex characters starting with 02 or 03). Paste any public key or choose a target puzzle below to validate offline and generate `in.txt` and the matching `-d` command.",
    fileContent: {
      filename: "p40_in.txt",
      content: `8000000000
ffffffffff
03a2efa402fd5268400c77c20e574ba86409ededee7c4020e4b9f0edbee53de0d4`,
    },
    command: `./kangaroo -t 0 -gpu -d 12 -o p40_found.txt p40_in.txt`,
    notes: [
      "Line 1 = range start (hex, no `0x`); Line 2 = range end (hex, no `0x`); Line 3+ = target compressed public key(s).",
      "`-t 0` disables CPU threads so only the GPU runs (recommended when using `-gpu`).",
      "`-d` sets trailing zero bits for Distinguished Points (DP) and auto-tunes to the selected puzzle's bit range (e.g. `-d 12` for Puzzle #40, `-d 28` for Puzzle #135).",
    ],
  },
  {
    title: "3. Saving & resuming workfiles on long runs",
    summary: "On high-bit puzzles, never run Kangaroo without periodic workfile saves (`-w` and `-wi`) — otherwise a reboot or power loss discards all collected Distinguished Points.",
    command: `./kangaroo -t 0 -gpu -gpuId 0 -d 28 -w work_gpu0.txt -wi 300 -o found.txt p135_in.txt`,
    notes: [
      "`-w work_gpu0.txt` saves your DP table to disk; `-wi 300` writes a checkpoint every 300 seconds (5 minutes).",
      "To resume after a stop, pass `-i work_gpu0.txt -w work_gpu0.txt`.",
      "To merge workfiles from two separate GPUs or machines and check for a tame/wild collision: `./kangaroo -wm work_a.txt work_b.txt merged.txt`.",
    ],
  },
  {
    title: "4. Distributed multi-GPU mode (Server + Clients)",
    summary: "Kangaroo includes built-in TCP client/server networking so multiple rigs can contribute Distinguished Points to one central DP table.",
    command: `# On the coordinator server (stores the shared DP table):
./kangaroo -s -d 28 -w server_work.txt -wi 600 -o found.txt p135_in.txt

# On each GPU worker node:
./kangaroo -t 0 -gpu -c 192.168.1.10 -p 17403`,
    notes: [
      "`-s` starts the server on default port `17403` (change with `-sp <port>`). Keep it on a private LAN or VPN — do not expose the port to the public internet.",
      "Workers (`-c <server-ip>`) automatically receive the range, pubkey, and DP setting from the server and stream Distinguished Points back.",
    ],
  },
];

export const OTHER_TOOLS = [
  {
    name: "cuBitCrack / clBitCrack",
    accent: "amber" as const,
    role: "GPU brute-force for Hash160-only puzzles (#71, #72, #73…)",
    summary: "Scans sequential or custom hex ranges directly on NVIDIA (CUDA) or AMD/Intel (OpenCL) GPUs and compares HASH160 against one or more `1…` legacy addresses.",
    example: `./cuBitCrack -b 64 -t 256 -p 256 --keyspace 400000000000000000:7fffffffffffffffff -o found.txt 1PWo3JeB9jrGwfHDNpdGK54CRas7fsVzXU`,
    bullets: [
      "`-b` (blocks), `-t` (threads per block), and `-p` (points per thread) tune GPU occupancy — test small values first to avoid driver timeouts.",
      "`--keyspace start:end` sets the exact hex range; add `-c` (compressed) which is the default for all Bitcoin puzzle addresses.",
      "Use `--continue progress.txt` to save your cursor on sequential scans.",
    ],
  },
  {
    name: "BitCrackRandomiser",
    accent: "blue" as const,
    role: "Coordinated random-range pool wrapper for cuBitCrack / VanitySearch",
    summary: "Divides huge Hash160 ranges (like Puzzle #71) into smaller hex prefixes so many volunteers avoid scanning the exact same sub-ranges twice.",
    example: `# Configured via settings.txt (target puzzle, GPU tool path, worker token)
./BitCrackRandomiser`,
    bullets: [
      "Tracks already-scanned hex prefixes on a coordinator server while each worker runs its own local GPU scanner.",
      "Trust model: read the pool rules carefully — solo scanning keeps 100% of a found key, whereas pooled setups may involve reward-sharing or trust in the wrapper binary.",
    ],
  },
  {
    name: "RCKangaroo",
    accent: "green" as const,
    role: "High-throughput modern CUDA Kangaroo solver",
    summary: "An optimized GPU Pollard's Kangaroo implementation targeting modern NVIDIA GPUs (RTX 30xx/40xx/50xx) with lower overhead per operation and efficient DP handling.",
    example: `./rckangaroo -dp 28 -range 135 -start 4000000000000000000000000000000000 -pubkey 02145d2611c823a396ef6712ce0f712f09b9b4f3135e3e0aa3230fb9b6d08d1e16`,
    bullets: [
      "Uses the same mathematical O(√N) Kangaroo algorithm as JeanLucPons/Kangaroo with tighter CUDA kernels.",
      "Always benchmark and verify against a solved puzzle (such as #40 or #65) before committing GPU hours.",
    ],
  },
  {
    name: "VanitySearch",
    accent: "indigo" as const,
    role: "Ultra-fast GPU/CPU secp256k1 key & prefix generator",
    summary: "Originally built for vanity Bitcoin addresses, VanitySearch is also used as a fast secp256k1 engine and range-scanning backend by several puzzle tools.",
    example: `./VanitySearch -gpu -t 0 -stop 1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH`,
    bullets: [
      "Useful for benchmarking your GPU's raw secp256k1 + HASH160 speed (MKey/s) and testing address-matching pipelines.",
      "Remember that random vanity search across the full 256-bit space will never hit a puzzle key — puzzle hunting always constrains the search to `[2^(n-1), 2^n - 1]`.",
    ],
  },
];

export const POST_FIND_CHECKLIST = [
  "Stop all public-facing miners/pools immediately and copy the found hex private key to an air-gapped or offline-prepared browser tab.",
  "Verify the key in this workbench's Verify key tool (offline mode) to confirm it derives the exact puzzle address and bit length.",
  "Do NOT paste the key into online wallets, Telegram bots, or public block explorers.",
  "Do NOT broadcast your sweep transaction to the public mempool — front-running bots watch for exposed puzzle public keys and can replace low-bit spends in seconds.",
  "Build and sign the sweep locally in Build sweep with a strong fee and submit the signed raw hex through a private mining pool (such as MARA Slipstream).",
];

/** Plain-text summary sections used by the build-time static HTML generator for /hunting. */
export const HUNTING_SECTIONS: ContentSection[] = [
  {
    id: "hunting-overview",
    title: "Choosing a Bitcoin puzzle hunting method",
    body: [
      "Bitcoin puzzle targets fall into two completely different mathematical classes depending on whether the puzzle's compressed public key has ever been revealed on-chain.",
      "- Hash160-only puzzles (e.g. #71, #72, #73): only the 1… address is known, so you must scan keys directly with O(N) brute-force GPU tools such as cuBitCrack or KeyHunt address mode.",
      "- Exposed public-key puzzles (#135, #140, #145, #150, #155, #160): an earlier outgoing transaction revealed the public key, unlocking O(√N) ECDLP solvers such as Pollard's Kangaroo and KeyHunt BSGS.",
    ],
  },
  {
    id: "keyhunt-guide",
    title: "KeyHunt tutorial (BSGS, Address, and XPOINT modes)",
    body: [
      "KeyHunt (albertobsd/keyhunt) is a multi-threaded C/C++ CPU solver that supports Baby-Step Giant-Step (-m bsgs), legacy address scanning (-m address), raw HASH160 (-m rmd160), and 32-byte x-only public keys (-m xpoint).",
      "- Always verify your build first on a small solved puzzle such as Puzzle #40 (-b 40) before running long jobs.",
      "- Tune -k to fit your system RAM, use -r start:end for exact hex ranges, and enable -R for randomized sub-range scanning.",
    ],
  },
  {
    id: "kangaroo-guide",
    title: "Pollard's Kangaroo tutorial (GPU & distributed)",
    body: [
      "Pollard's Kangaroo (JeanLucPons/Kangaroo and RCKangaroo) solves the elliptic-curve discrete logarithm inside a bounded range [start, end] in roughly 2.08 × √(end − start) group operations.",
      "- Create a 3-line input file containing the hex start, hex end, and 66-character compressed public key.",
      "- Choose the Distinguished Point bit count (-d) to match the puzzle size, save workfiles periodically (-w / -wi), and use client/server mode (-s / -c) across multiple GPUs.",
    ],
  },
  {
    id: "other-tools",
    title: "Other tools & post-discovery security",
    body: [
      "GPU Hash160 scanners (cuBitCrack, BitCrackRandomiser, VanitySearch) handle address-only puzzles where Kangaroo and BSGS cannot run.",
      "- Once a key is found, verify it offline in Verify key, build the sweep locally in Build sweep, and submit privately (e.g. MARA Slipstream) rather than broadcasting to the public mempool.",
    ],
  },
];
