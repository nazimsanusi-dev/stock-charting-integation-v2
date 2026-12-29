import type { RotationQuadrant } from "./types";

// Warna & label kuadran rotation (RRG). Ikut arah jam: Improving → Leading → Weakening → Lagging.
export const QUADRANT_META: Record<Exclude<RotationQuadrant, "">, { label: string; color: string; badge: string; order: number; hint: string }> = {
  Leading: {
    label: "Leading", color: "#26A69A", order: 0,
    badge: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40",
    hint: "Lebih kuat dari indeks dan makin kuat",
  },
  Improving: {
    label: "Improving", color: "#3B82F6", order: 1,
    badge: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/40",
    hint: "Masih lemah berbanding indeks tetapi mula pulih",
  },
  Weakening: {
    label: "Weakening", color: "#F59E0B", order: 2,
    badge: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/40",
    hint: "Masih kuat tetapi momentum menurun",
  },
  Lagging: {
    label: "Lagging", color: "#EF5350", order: 3,
    badge: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40",
    hint: "Lebih lemah dari indeks dan makin lemah",
  },
};

export function quadrantMeta(q: RotationQuadrant | null | undefined) {
  return q ? QUADRANT_META[q as Exclude<RotationQuadrant, "">] : undefined;
}
