import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { CheckCircle2, Hash, Lock, Unlock, XCircle } from "lucide-react";
import { ripemd160Hex } from "@workspace/btc-core/ripemd160";
import { CopyButton } from "@/components/kit";
import { cn } from "@/lib/utils";

export const DONATION_HASH160 = "d206e9b565c6b599c7afe45495a4561854f847f6";

export function computeAddressRmd160(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return ripemd160Hex(trimmed);
}

export type BitDepth = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type ColorChannels = readonly [boolean, boolean, boolean, boolean, boolean, boolean];

export const BIT_PLANE_OPTIONS: readonly { value: BitDepth; label: string }[] = [
  { value: 0, label: "Bit 0 (LSB0)" },
  { value: 1, label: "Bit 1 (LSB1)" },
  { value: 2, label: "Bit 2 (Plane 2)" },
  { value: 3, label: "Bit 3 (Plane 3)" },
  { value: 4, label: "Bit 4 (Plane 4)" },
  { value: 5, label: "Bit 5 (Plane 5)" },
  { value: 6, label: "Bit 6 (Plane 6)" },
  { value: 7, label: "Bit 7 (MSB7)" },
] as const;

const COLOR_CHANNEL_DEFS = [
  {
    idx: 0 as const,
    label: "R",
    onClass: "border-red-500 bg-red-600 text-white",
    glowHex: "#ef4444",
    darkRgb: [116, 12, 16] as const,
    lightRgb: [252, 244, 244] as const,
  },
  {
    idx: 1 as const,
    label: "G",
    onClass: "border-emerald-500 bg-emerald-600 text-white",
    glowHex: "#10b981",
    darkRgb: [8, 92, 56] as const,
    lightRgb: [242, 252, 248] as const,
  },
  {
    idx: 2 as const,
    label: "B",
    onClass: "border-blue-500 bg-blue-600 text-white",
    glowHex: "#3b82f6",
    darkRgb: [16, 48, 128] as const,
    lightRgb: [242, 246, 252] as const,
  },
  {
    idx: 3 as const,
    label: "C",
    onClass: "border-cyan-500 bg-cyan-500 text-slate-950",
    glowHex: "#06b6d4",
    darkRgb: [8, 84, 104] as const,
    lightRgb: [240, 250, 252] as const,
  },
  {
    idx: 4 as const,
    label: "M",
    onClass: "border-fuchsia-500 bg-fuchsia-600 text-white",
    glowHex: "#d946ef",
    darkRgb: [108, 16, 112] as const,
    lightRgb: [252, 242, 252] as const,
  },
  {
    idx: 5 as const,
    label: "Y",
    onClass: "border-yellow-500 bg-yellow-400 text-slate-950",
    glowHex: "#facc15",
    darkRgb: [108, 76, 4] as const,
    lightRgb: [252, 250, 240] as const,
  },
] as const;

export interface DonationCoinOption {
  id: string;
  shortLabel: string;
  label: string;
  network: string;
  address: string;
  rmd160: string;
  bitPlane: string;
  /** Physical RGB LSB storage plane (channel 0=R, 1=G, 2=B; bit 0 or 1) */
  channel: 0 | 1 | 2;
  bit: 0 | 1;
  /** Mini-puzzle unlock combination: [R, G, B, C, M, Y] switches + puzzleBit (0..7) */
  combo: ColorChannels;
  puzzleBit: BitDepth;
  comboLabel: string;
  swatchClass: string;
  activeBtnClass: string;
  cardBorderClass: string;
  cardBgClass: string;
  badgeClass: string;
}

const RAW_DONATION_COINS = [
  {
    id: "btc-segwit",
    shortLabel: "BTC SegWit",
    label: "Native SegWit P2WPKH (bc1q)",
    network: "Bitcoin",
    address: "bc1q6grwndt9c66en3a0u32ftfzkrp20s3lkhtkvw7",
    bitPlane: "R-LSB0",
    channel: 0 as const,
    bit: 0 as const,
    combo: [true, false, false, false, false, false] as const,
    puzzleBit: 0 as const,
    comboLabel: "R · Bit 0",
    swatchClass: "bg-orange-500",
    activeBtnClass: "border-orange-500 bg-orange-600 text-white shadow-xs",
    cardBorderClass: "border-orange-400/70 dark:border-orange-500/55",
    cardBgClass:
      "bg-gradient-to-br from-orange-500/11 via-orange-400/5 to-amber-500/8 dark:from-orange-500/15 dark:via-orange-500/7 dark:to-amber-500/9",
    badgeClass: "border-orange-400/50 bg-orange-500/15 text-orange-700 dark:text-orange-300",
  },
  {
    id: "btc-nested",
    shortLabel: "BTC Nested",
    label: "Nested SegWit P2SH-P2WPKH (3…)",
    network: "Bitcoin",
    address: "3A3VQbccs9gEhfGhMDyDYGGF65Y8C44BYU",
    bitPlane: "R-LSB1",
    channel: 0 as const,
    bit: 1 as const,
    combo: [true, true, false, false, false, true] as const,
    puzzleBit: 2 as const,
    comboLabel: "R+G+Y · Bit 2",
    swatchClass: "bg-amber-500",
    activeBtnClass: "border-amber-500 bg-amber-600 text-white shadow-xs",
    cardBorderClass: "border-amber-400/70 dark:border-amber-500/55",
    cardBgClass:
      "bg-gradient-to-br from-amber-500/11 via-amber-400/5 to-yellow-500/8 dark:from-amber-500/15 dark:via-amber-500/7 dark:to-yellow-500/9",
    badgeClass: "border-amber-400/50 bg-amber-500/15 text-amber-800 dark:text-amber-300",
  },
  {
    id: "xec",
    shortLabel: "eCash (XEC)",
    label: "eCash CashAddr — P2PKH",
    network: "eCash",
    address: "ecash:qrfqd6d4vhrttxw84lj9f9dy2cv9f7z87cl2hwcpg2",
    bitPlane: "G-LSB0",
    channel: 1 as const,
    bit: 0 as const,
    combo: [false, true, true, true, false, false] as const,
    puzzleBit: 3 as const,
    comboLabel: "G+B+C · Bit 3",
    swatchClass: "bg-sky-500",
    activeBtnClass: "border-sky-500 bg-sky-600 text-white shadow-xs",
    cardBorderClass: "border-sky-400/70 dark:border-sky-500/55",
    cardBgClass:
      "bg-gradient-to-br from-sky-500/11 via-sky-400/5 to-cyan-500/8 dark:from-sky-500/15 dark:via-sky-500/7 dark:to-cyan-500/9",
    badgeClass: "border-sky-400/50 bg-sky-500/15 text-sky-800 dark:text-sky-300",
  },
  {
    id: "bch",
    shortLabel: "BCH",
    label: "Bitcoin Cash CashAddr",
    network: "Bitcoin Cash",
    address: "bitcoincash:qrfqd6d4vhrttxw84lj9f9dy2cv9f7z87cx8r9rmwa",
    bitPlane: "G-LSB1",
    channel: 1 as const,
    bit: 1 as const,
    combo: [false, true, false, true, false, true] as const,
    puzzleBit: 4 as const,
    comboLabel: "G+C+Y · Bit 4",
    swatchClass: "bg-emerald-500",
    activeBtnClass: "border-emerald-500 bg-emerald-600 text-white shadow-xs",
    cardBorderClass: "border-emerald-400/70 dark:border-emerald-500/55",
    cardBgClass:
      "bg-gradient-to-br from-emerald-500/11 via-emerald-400/5 to-teal-500/8 dark:from-emerald-500/15 dark:via-emerald-500/7 dark:to-teal-500/9",
    badgeClass: "border-emerald-400/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  {
    id: "btg",
    shortLabel: "BTG",
    label: "Bitcoin Gold Legacy P2PKH",
    network: "Bitcoin Gold",
    address: "GczSbjHhRErGADuKrBgEkhtbtCqp3q2q4e",
    bitPlane: "B-LSB0",
    channel: 2 as const,
    bit: 0 as const,
    combo: [true, false, true, false, true, false] as const,
    puzzleBit: 5 as const,
    comboLabel: "R+B+M · Bit 5",
    swatchClass: "bg-violet-500",
    activeBtnClass: "border-violet-500 bg-violet-600 text-white shadow-xs",
    cardBorderClass: "border-violet-400/70 dark:border-violet-500/55",
    cardBgClass:
      "bg-gradient-to-br from-violet-500/11 via-violet-400/5 to-purple-500/8 dark:from-violet-500/15 dark:via-violet-500/7 dark:to-purple-500/9",
    badgeClass: "border-violet-400/50 bg-violet-500/15 text-violet-800 dark:text-violet-300",
  },
  {
    id: "ltc",
    shortLabel: "Litecoin (LTC)",
    label: "Litecoin Legacy P2PKH",
    network: "Litecoin",
    address: "LeNUSpGaX3V2LZJC6P1RbxcUBFRF7BBhru",
    bitPlane: "B-LSB1",
    channel: 2 as const,
    bit: 1 as const,
    combo: [false, false, true, true, true, false] as const,
    puzzleBit: 6 as const,
    comboLabel: "B+C+M · Bit 6",
    swatchClass: "bg-blue-500",
    activeBtnClass: "border-blue-500 bg-blue-600 text-white shadow-xs",
    cardBorderClass: "border-blue-400/70 dark:border-blue-500/55",
    cardBgClass:
      "bg-gradient-to-br from-blue-500/11 via-blue-400/5 to-indigo-500/8 dark:from-blue-500/15 dark:via-blue-500/7 dark:to-indigo-500/9",
    badgeClass: "border-blue-400/50 bg-blue-500/15 text-blue-800 dark:text-blue-300",
  },
] as const;

export const DONATION_COINS: readonly DonationCoinOption[] = RAW_DONATION_COINS.map((coin) => ({
  ...coin,
  rmd160: computeAddressRmd160(coin.address),
}));

const RMD160_DECOYS: readonly { rmd160: string; tag: string }[] = [
  { rmd160: computeAddressRmd160("btcbuild2sweep-decoy-alpha"), tag: "Decoy α" },
  { rmd160: computeAddressRmd160("btcbuild2sweep-decoy-beta"), tag: "Decoy β" },
  { rmd160: computeAddressRmd160("btcbuild2sweep-decoy-gamma"), tag: "Decoy γ" },
];

const QR_SIZE = 112;
const REVEAL_WINDOW_SECONDS = 40;

function getRoundRmd160Options(round: number, coins: readonly DonationCoinOption[]) {
  const items = [
    ...coins.map((c) => ({ value: c.rmd160, label: `${c.rmd160.slice(0, 12)}…${c.rmd160.slice(-4)}` })),
    ...RMD160_DECOYS.map((d) => ({ value: d.rmd160, label: `${d.rmd160.slice(0, 12)}…${d.rmd160.slice(-4)}` })),
  ];
  // Deterministically permute option order per round so position cannot be memorized
  const stride = 2 * round + 1;
  const out: typeof items = [];
  const used = new Set<number>();
  let idx = (round * 3) % items.length;
  while (out.length < items.length) {
    while (used.has(idx)) idx = (idx + 1) % items.length;
    used.add(idx);
    out.push(items[idx]!);
    idx = (idx + stride) % items.length;
  }
  return out;
}

function rotateChannels(combo: ColorChannels, shift: number): ColorChannels {
  const len = combo.length;
  const s = ((shift % len) + len) % len;
  return [
    combo[(0 + s) % len]!,
    combo[(1 + s) % len]!,
    combo[(2 + s) % len]!,
    combo[(3 + s) % len]!,
    combo[(4 + s) % len]!,
    combo[(5 + s) % len]!,
  ] as const;
}

function getRoundCoins(round: number): readonly DonationCoinOption[] {
  if (round === 0) return DONATION_COINS;
  // On subsequent rounds, ensure every coin requires 2–3 color switches (never 1)
  // and lives on Bit Planes 0–6 so Bit 7 (MSB7) is always a guaranteed-locked reset plane.
  return DONATION_COINS.map((coin, idx) => {
    const baseCombo: ColorChannels =
      idx === 0 ? ([true, false, false, true, false, false] as const) : coin.combo;
    const rotated = rotateChannels(baseCombo, round + idx);
    const puzzleBit = (((coin.puzzleBit + round) % 7) as BitDepth);
    const activeLabels = COLOR_CHANNEL_DEFS.filter((d) => rotated[d.idx]).map((d) => d.label);
    return {
      ...coin,
      combo: rotated,
      puzzleBit,
      comboLabel: `${activeLabels.join("+")} · Bit ${puzzleBit}`,
    };
  });
}

export function MultiDonationBanner() {
  // Start tuned to BTC SegWit (R · Bit 0 + matching address) so the first QR is immediately scannable
  const [puzzleRound, setPuzzleRound] = useState(0);
  const [channels, setChannels] = useState<[boolean, boolean, boolean, boolean, boolean, boolean]>([
    true,
    false,
    false,
    false,
    false,
    false,
  ]);
  const [bitDepth, setBitDepth] = useState<BitDepth>(0);
  const [selectedRmd160, setSelectedRmd160] = useState<string>(DONATION_COINS[0].rmd160);
  const [discovered, setDiscovered] = useState<Set<string>>(() => new Set([DONATION_COINS[0].id]));
  const [congratsCoin, setCongratsCoin] = useState<DonationCoinOption | null>(null);
  const [revealSecondsLeft, setRevealSecondsLeft] = useState<number | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const lastMatchedIdRef = useRef<string | null>(DONATION_COINS[0].id);
  const sourceRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const outputRef = useRef<HTMLCanvasElement | null>(null);

  const activeCoins = useMemo(() => getRoundCoins(puzzleRound), [puzzleRound]);
  const rmd160Options = useMemo(
    () => getRoundRmd160Options(puzzleRound, activeCoins),
    [puzzleRound, activeCoins],
  );

  const addressMatchedCoin = useMemo(() => {
    if (!selectedRmd160) return null;
    return activeCoins.find((c) => c.rmd160 === selectedRmd160) ?? null;
  }, [activeCoins, selectedRmd160]);

  const planeMatched =
    activeCoins.find(
      (c) =>
        c.puzzleBit === bitDepth &&
        c.combo.every((flag, idx) => flag === channels[idx]),
    ) ?? null;

  const rmd160Matched =
    Boolean(planeMatched) &&
    Boolean(addressMatchedCoin) &&
    planeMatched!.id === addressMatchedCoin!.id;

  const matched = planeMatched && rmd160Matched ? planeMatched : null;

  useEffect(() => {
    const prevId = lastMatchedIdRef.current;
    const nextId = matched?.id ?? null;
    lastMatchedIdRef.current = nextId;
    if (!matched) {
      setCongratsCoin(null);
      setRevealSecondsLeft(null);
      return;
    }
    setDiscovered((prev) => {
      if (prev.has(matched.id)) return prev;
      const next = new Set(prev);
      next.add(matched.id);
      return next;
    });
    if (prevId !== nextId) {
      setCongratsCoin(matched);
      setRevealSecondsLeft(REVEAL_WINDOW_SECONDS);
    }
  }, [matched]);

  useEffect(() => {
    if (revealSecondsLeft === null) return;
    if (revealSecondsLeft <= 0) {
      // Simultaneously dismiss pop-ups, advance to a reshuffled round, and reset all 3 locks
      // so unlocking again requires changing address, bit plane, and multiple color channels.
      setCongratsCoin(null);
      setRevealSecondsLeft(null);
      setPuzzleRound((r) => r + 1);
      setChannels([false, false, false, false, false, false]);
      setBitDepth(7);
      setSelectedRmd160("");
      return;
    }
    const timer = window.setTimeout(() => {
      setRevealSecondsLeft((s) => (s !== null ? s - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [revealSecondsLeft]);

  const toggleChannel = (index: 0 | 1 | 2 | 3 | 4 | 5) => {
    setChannels((prev) => {
      const next: [boolean, boolean, boolean, boolean, boolean, boolean] = [...prev];
      next[index] = !next[index];
      return next;
    });
  };

  const selectPreset = (coin: DonationCoinOption) => {
    if (puzzleRound > 0) {
      // After a reset, picking a coin only selects its RMD-160 digest;
      // the user must still dial the matching Bit Plane and Color switches to reveal the QR.
      setSelectedRmd160(coin.rmd160);
      return;
    }
    setChannels([
      coin.combo[0],
      coin.combo[1],
      coin.combo[2],
      coin.combo[3],
      coin.combo[4],
      coin.combo[5],
    ]);
    setBitDepth(coin.puzzleBit);
    setSelectedRmd160(coin.rmd160);
  };

  useEffect(() => {
    const outCanvas = outputRef.current;
    if (!outCanvas) return;
    let outCtx: CanvasRenderingContext2D | null = null;
    try {
      outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
    } catch {
      return;
    }
    if (!outCtx) return;

    const planePixels: (Uint8ClampedArray | null)[] = DONATION_COINS.map((_, idx) => {
      const src = sourceRefs.current[idx];
      if (!src || src.width === 0 || src.height === 0) return null;
      const ctx = src.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      if (src.width !== QR_SIZE || src.height !== QR_SIZE) {
        const tmp = document.createElement("canvas");
        tmp.width = QR_SIZE;
        tmp.height = QR_SIZE;
        const tctx = tmp.getContext("2d", { willReadFrequently: true });
        if (!tctx) return null;
        tctx.imageSmoothingEnabled = false;
        tctx.drawImage(src, 0, 0, QR_SIZE, QR_SIZE);
        return tctx.getImageData(0, 0, QR_SIZE, QR_SIZE).data;
      }
      return ctx.getImageData(0, 0, QR_SIZE, QR_SIZE).data;
    });

    const activeIdx = matched ? DONATION_COINS.findIndex((c) => c.id === matched.id) : -1;
    const activeData = activeIdx >= 0 ? planePixels[activeIdx] : null;
    if (!planePixels[0]) return;

    const img = outCtx.createImageData(QR_SIZE, QR_SIZE);
    const dst = img.data;
    const pixelCount = QR_SIZE * QR_SIZE;
    const bitParity = bitDepth & 1;
    const activeDefs = COLOR_CHANNEL_DEFS.filter((def) => channels[def.idx]);

    for (let p = 0; p < pixelCount; p++) {
      const off = p * 4;
      let r = 0;
      let g = 0;
      let b = 0;

      if (activeData) {
        // Matched combo + bit depth + RMD-160: illuminate QR modules with the selected color channel(s)
        // while keeping high scan contrast and clearing LSBs for the 6 packed planes below.
        const isDark = activeData[off]! < 128;
        if (activeDefs.length > 0) {
          const x = p % QR_SIZE;
          const y = (p - x) / QR_SIZE;
          const t = (x + y) / ((QR_SIZE - 1) * 2);
          const scaled = t * Math.max(activeDefs.length - 1, 0);
          const i0 = Math.min(Math.floor(scaled), activeDefs.length - 1);
          const i1 = Math.min(i0 + 1, activeDefs.length - 1);
          const frac = scaled - i0;
          const c0 = isDark ? activeDefs[i0]!.darkRgb : activeDefs[i0]!.lightRgb;
          const c1 = isDark ? activeDefs[i1]!.darkRgb : activeDefs[i1]!.lightRgb;
          r = Math.round(c0[0] + (c1[0] - c0[0]) * frac) & 0xfc;
          g = Math.round(c0[1] + (c1[1] - c0[1]) * frac) & 0xfc;
          b = Math.round(c0[2] + (c1[2] - c0[2]) * frac) & 0xfc;
        } else {
          const base = isDark ? 0x00 : 0xfc;
          r = base;
          g = base;
          b = base;
        }
      } else {
        // Unmatched combo: render real XOR-combined interference of the selected RGB+CMY channels & bit plane
        const rBit = (planePixels[bitParity === 0 ? 0 : 1]?.[off] ?? 255) < 128 ? 1 : 0;
        const gBit = (planePixels[bitParity === 0 ? 2 : 3]?.[off] ?? 255) < 128 ? 1 : 0;
        const bBit = (planePixels[bitParity === 0 ? 4 : 5]?.[off] ?? 255) < 128 ? 1 : 0;
        const cBit = gBit ^ bBit;
        const mBit = rBit ^ bBit;
        const yBit = rBit ^ gBit;
        const depthFlip = ((p + bitDepth) & 1) && bitDepth >= 2 ? 1 : 0;
        const xorBit =
          (channels[0] ? rBit : 0) ^
          (channels[1] ? gBit : 0) ^
          (channels[2] ? bBit : 0) ^
          (channels[3] ? cBit : 0) ^
          (channels[4] ? mBit : 0) ^
          (channels[5] ? yBit : 0) ^
          depthFlip;

        const anyOn = channels.some(Boolean);
        if (!anyOn) {
          const mix = rBit ^ gBit ^ bBit ? 0x24 : 0x38;
          r = mix;
          g = mix;
          b = mix;
        } else {
          const rOn = channels[0] || channels[4] || channels[5];
          const gOn = channels[1] || channels[3] || channels[5];
          const bOn = channels[2] || channels[3] || channels[4];
          r = rOn ? (xorBit ? 0x20 : 0xd8) : 0x18;
          g = gOn ? (xorBit ? 0x20 : 0xd8) : 0x18;
          b = bOn ? (xorBit ? 0x20 : 0xd8) : 0x18;
        }
        // Clear LSBs before packing the 6 steganographic planes below
        r &= 0xfc;
        g &= 0xfc;
        b &= 0xfc;
      }

      // Always pack all 6 coin QR matrices into the 6 RGB LSB bit-planes (R0/R1/G0/G1/B0/B1)
      for (let i = 0; i < DONATION_COINS.length; i++) {
        const data = planePixels[i];
        if (!data) continue;
        const bitVal = data[off]! < 128 ? 1 : 0;
        if (!bitVal) continue;
        const coin = DONATION_COINS[i]!;
        const mask = 1 << coin.bit;
        if (coin.channel === 0) r |= mask;
        else if (coin.channel === 1) g |= mask;
        else b |= mask;
      }

      dst[off] = r;
      dst[off + 1] = g;
      dst[off + 2] = b;
      dst[off + 3] = 255;
    }

    outCtx.putImageData(img, 0, 0);
    setCanvasReady(true);
  }, [channels, bitDepth, matched]);

  const activeChannelDefs = COLOR_CHANNEL_DEFS.filter((def) => channels[def.idx]);
  const activeChannelsLabel = activeChannelDefs.map((def) => def.label).join("+") || "None";

  const qrIlluminationStyle = useMemo(() => {
    if (!matched || activeChannelDefs.length === 0) return undefined;
    const colors = activeChannelDefs.map((d) => d.glowHex);
    const glowShadows = colors.map((hex, i) => {
      const spread = 10 + i * 7;
      const offsetX = colors.length > 1 ? (i - (colors.length - 1) / 2) * 5 : 0;
      return `${offsetX}px 0 ${spread}px ${hex}99`;
    });
    const borderGradient =
      colors.length === 1
        ? `linear-gradient(135deg, ${colors[0]}, ${colors[0]})`
        : `linear-gradient(135deg, ${colors.join(", ")})`;
    return {
      backgroundImage: borderGradient,
      boxShadow: glowShadows.join(", "),
    };
  }, [matched, activeChannelDefs]);

  return (
    <section
      aria-label="Multi-coin cryptocurrency donation QR"
      data-testid="section-top-donation"
      data-unlocked-coin={matched?.id ?? "locked"}
      className={cn(
        "relative mb-4 overflow-hidden rounded-lg border-[1.5px] border-neutral-800/85 shadow-sm backdrop-blur-md antialiased transition-all duration-500 ease-out dark:border-neutral-400/75",
        matched ? matched.cardBgClass : "bg-card/40 dark:bg-card/35",
      )}
    >
      {/* Hidden source QR canvases used to encode all 6 RGB LSB bit-planes */}
      <div className="hidden" aria-hidden="true">
        {DONATION_COINS.map((coin, idx) => (
          <QRCodeCanvas
            key={coin.id}
            ref={(el) => {
              sourceRefs.current[idx] = el;
            }}
            value={coin.address}
            size={QR_SIZE}
            level="M"
            marginSize={4}
            bgColor="#ffffff"
            fgColor="#000000"
          />
        ))}
      </div>

      <div className="grid gap-3 p-3.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:px-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              data-testid="heading-top-donation-title"
              className="font-display text-[18px] font-extrabold uppercase tracking-[0.1em] text-primary antialiased sm:text-[19.5px]"
            >
              CRYPTO DONATIONS · RGB BIT-PLANE PUZZLE
            </h2>
            <span
              data-testid="text-top-donation-bitplane"
              className={cn(
                "inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wider transition-colors duration-500",
                matched
                  ? matched.badgeClass
                  : "border-border bg-muted/85 text-foreground/85",
              )}
            >
              {matched ? <Unlock className="size-3" /> : <Lock className="size-3" />}
              {matched
                ? `Unlocked · ${matched.bitPlane}`
                : `Scrambled · ${activeChannelsLabel} · Bit ${bitDepth}`}
            </span>
            <span
              data-testid="text-top-donation-progress"
              className="rounded border border-border bg-background/85 px-2 py-0.5 font-mono text-[12px] font-semibold text-foreground/85"
            >
              {discovered.size}/{DONATION_COINS.length} unlocked
            </span>
          </div>

          <p className="text-[14.5px] font-medium leading-snug text-foreground antialiased" data-testid="text-top-donation-intro">
            <span className="font-bold text-foreground">Like puzzles? 😊 Crack this one to show your appreciation!</span>{" "}
            Match the <span className="font-mono text-[13px] font-semibold">RGB·CMY</span> channels, <span className="font-mono text-[13px] font-semibold">Bit Plane</span> depth, and <span className="font-mono text-[13px] font-semibold">RMD-160</span> digest to reveal each hidden donation QR code.
          </p>

          {/* Interactive RGB+CMY channel switches + Bit-Plane dropdown + RMD-160 puzzle controls */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-background/80 px-3 py-2 backdrop-blur-xs">
            <div className="inline-flex items-center gap-1.5">
              <span className="font-mono text-[12px] font-bold uppercase tracking-wider text-foreground/85">
                Colors
              </span>
              <div className="inline-flex flex-wrap gap-1" role="group" aria-label="Color channel switches">
                {COLOR_CHANNEL_DEFS.map(({ idx, label, onClass }) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={channels[idx]}
                    data-testid={`button-qr-channel-${label.toLowerCase()}`}
                    onClick={() => toggleChannel(idx)}
                    className={cn(
                      "min-w-7.5 rounded border px-2 py-0.5 font-mono text-[12.5px] font-bold transition-colors",
                      channels[idx]
                        ? onClass
                        : "border-border bg-background text-foreground/80 hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <label
                htmlFor="donation-bit-plane-select"
                className="font-mono text-[12px] font-bold uppercase tracking-wider text-foreground/85"
              >
                Bit Plane
              </label>
              <select
                id="donation-bit-plane-select"
                aria-label="Bit plane depth"
                data-testid="select-qr-bit-depth"
                value={bitDepth}
                onChange={(e) => setBitDepth(Number(e.target.value) as BitDepth)}
                className="rounded border border-input bg-background px-2.5 py-0.5 font-mono text-[12.5px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                {BIT_PLANE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1.5">
              <label
                htmlFor="donation-rmd160-select"
                className="inline-flex items-center gap-1 font-mono text-[12px] font-bold uppercase tracking-wider text-foreground/85"
              >
                <Hash className="size-3.5" />
                RMD-160
              </label>
              <select
                id="donation-rmd160-select"
                aria-label="RMD-160 digest"
                data-testid="select-qr-rmd160"
                value={selectedRmd160}
                onChange={(e) => setSelectedRmd160(e.target.value)}
                className="rounded border border-input bg-background px-2.5 py-0.5 font-mono text-[12.5px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <option value="">— Select RMD-160 —</option>
                {rmd160Options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <span
                data-testid="text-qr-rmd160-status"
                title={selectedRmd160 ? `RIPEMD-160: ${selectedRmd160}` : "Pick the matching RMD-160 digest"}
                className={cn(
                  "inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[12px] font-semibold transition-colors",
                  rmd160Matched
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "border-border bg-muted/80 text-foreground/80",
                )}
              >
                {rmd160Matched ? (
                  <CheckCircle2 className="size-3.5 shrink-0" />
                ) : (
                  <XCircle className="size-3.5 shrink-0 opacity-75" />
                )}
                <span data-testid="text-qr-rmd160-digest">
                  {rmd160Matched ? "match" : selectedRmd160 ? "locked" : "unset"}
                </span>
              </span>
            </div>
          </div>

          {/* Quick color-coded coin toggles */}
          <div
            role="radiogroup"
            aria-label="Quick-select donation cryptocurrency"
            data-testid="toggle-top-donation-coin"
            className="flex flex-wrap gap-1.5"
          >
            {activeCoins.map((coin) => {
              const active = matched?.id === coin.id;
              const selectedAddr = puzzleRound > 0 && addressMatchedCoin?.id === coin.id;
              return (
                <button
                  key={coin.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`button-donation-coin-${coin.id}`}
                  onClick={() => selectPreset(coin)}
                  title={
                    puzzleRound > 0
                      ? `Load ${coin.shortLabel} address for RMD-160 (then dial ${coin.comboLabel})`
                      : `Dial ${coin.comboLabel} (${coin.bitPlane}) + RMD-160`
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[12.5px] font-semibold transition-colors",
                    active
                      ? coin.activeBtnClass
                      : selectedAddr
                        ? "border-primary/70 bg-primary/10 text-foreground"
                        : "border-border bg-background/85 text-foreground/80 hover:border-foreground/40 hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "size-2 rounded-full",
                      active ? "bg-white" : coin.swatchClass,
                    )}
                  />
                  <span>{coin.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {matched ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <div className="text-[14px] font-semibold text-foreground">
                {matched.network} — <span className="font-medium text-foreground/80">{matched.label}</span>{" "}
                <span className="font-mono text-[12.5px] font-semibold text-foreground/75">({matched.comboLabel})</span>
              </div>
              <code
                data-testid="text-top-donation-address"
                className="max-w-full break-all rounded border border-border bg-background/95 px-2.5 py-1 font-mono text-[12.5px] font-semibold text-foreground"
              >
                {matched.address}
              </code>
              <CopyButton
                value={matched.address}
                label="Copy address"
                testId="button-copy-top-donation-address"
                className="px-2.5 py-1 text-[12.5px] font-semibold"
              />
            </div>
          ) : (
            <div
              data-testid="text-top-donation-scrambled"
              className="rounded-md border border-dashed border-border bg-background/70 px-3 py-2 text-[13px] font-medium text-foreground/85"
            >
              {planeMatched ? (
                <>
                  Bit-plane <span className="font-mono font-bold text-foreground">{planeMatched.bitPlane}</span> aligned ({activeChannelsLabel} · Bit {bitDepth}), but the <span className="font-mono font-bold text-foreground">RMD-160</span> digest does not match yet — pick the matching digest above (target prefix <span className="font-mono font-bold text-foreground">{planeMatched.rmd160.slice(0, 10)}…</span>){puzzleRound === 0 ? " or pick a coin button" : ""}.
                </>
              ) : addressMatchedCoin && puzzleRound > 0 ? (
                <>
                  Round {puzzleRound + 1} · <span className="font-mono font-bold text-foreground">RMD-160 ✓</span> ({addressMatchedCoin.shortLabel}) — now align <span className="font-mono font-bold text-foreground">Bit Plane {addressMatchedCoin.puzzleBit === bitDepth ? "✓" : "✗"}</span> and <span className="font-mono font-bold text-foreground">Colors {addressMatchedCoin.combo.every((f, i) => f === channels[i]) ? "✓" : "✗"}</span> to unlock.
                </>
              ) : (
                <>
                  {puzzleRound > 0 ? `Round ${puzzleRound + 1} reshuffled · ` : ""}No address locked at <span className="font-mono font-bold text-foreground">{activeChannelsLabel} · Bit {bitDepth}</span> — the QR shows raw bit-plane interference. Match Colors (R/G/B/C/M/Y), Bit Plane (0–7), and RMD-160 digest above.
                </>
              )}
            </div>
          )}

          <div className="font-mono text-[12px] font-medium text-foreground/80">
            Shared HASH160: <span className="break-all font-semibold text-foreground">{DONATION_HASH160}</span> · 6 QR planes packed in RGB LSBs (R0/R1/G0/G1/B0/B1).
          </div>
        </div>

        <div className="mx-auto flex flex-col items-center gap-1.5">
          {congratsCoin && (
            <div
              role="status"
              aria-live="polite"
              data-testid="popup-top-donation-congrats"
              className="flex items-center gap-1.5 rounded-md border border-yellow-500 bg-yellow-300 px-3 py-1 text-black shadow-md animate-in fade-in zoom-in-95 duration-200"
            >
              <span className="font-display text-[15px] font-extrabold tracking-wide text-black">
                $ You Did It!
              </span>
              {revealSecondsLeft !== null && (
                <span
                  data-testid="text-top-donation-countdown"
                  className="rounded border border-black/30 bg-yellow-200 px-1.5 py-0.25 font-mono text-[12px] font-bold text-black tnum"
                >
                  {revealSecondsLeft}s
                </span>
              )}
              <button
                type="button"
                onClick={() => setCongratsCoin(null)}
                aria-label="Dismiss congratulations"
                className="ml-0.5 text-[14px] font-bold leading-none text-black/80 hover:text-black"
              >
                ×
              </button>
            </div>
          )}
          <div
            style={qrIlluminationStyle}
            className={cn(
              "rounded-lg p-[2.5px] transition-all duration-500 ease-out",
              !matched && "border border-border bg-transparent p-0",
            )}
            data-testid="top-donation-qr"
          >
            <div className="flex flex-col items-center gap-1 rounded-[6px] bg-white p-1.5 shadow-sm">
              <canvas
                ref={outputRef}
                width={QR_SIZE}
                height={QR_SIZE}
                aria-label={
                  matched
                    ? `Scan to donate ${matched.network} (${matched.label})`
                    : "Scrambled RGB bit-plane interference pattern"
                }
                data-testid="canvas-top-donation-qr"
                className={cn("block size-[112px]", !canvasReady && "hidden")}
              />
              {!canvasReady && matched && (
                <QRCodeSVG
                  value={matched.address}
                  size={QR_SIZE}
                  level="M"
                  marginSize={4}
                  bgColor="#ffffff"
                  fgColor="#000000"
                  className="block"
                  title={`Scan to donate ${matched.network} (${matched.label})`}
                />
              )}
            </div>
          </div>
          {congratsCoin && (
            <div
              role="status"
              aria-live="polite"
              data-testid="popup-top-donation-scan"
              className="max-w-[205px] rounded-md border border-yellow-500 bg-yellow-300 px-2.5 py-1 text-center font-mono text-[12px] font-extrabold leading-tight text-black shadow-md animate-in fade-in zoom-in-95 duration-200"
            >
              SCAN ME NOW TO DONATE TO THE BTCBuild2Sweep.com Project!
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
