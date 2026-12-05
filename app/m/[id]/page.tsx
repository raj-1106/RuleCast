import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getMarket, getSpec } from "@/lib/store";
import { getMarketView } from "@/lib/marketView";
import MarketClient from "./MarketClient";

export const dynamic = "force-dynamic";

const parseId = (id: string) => {
  const n = Number(id);
  return /^\d+$/.test(id) && Number.isSafeInteger(n) && n >= 1 ? n : null;
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const id = parseId((await params).id);
  const rec = id && getMarket(id);
  const json = rec && getSpec(rec.specHash);
  if (!json) return { title: "Market not found" };
  const spec = JSON.parse(json);
  const text = `Resolves YES if: ${spec.resolvesYesIf}`;
  const description = text.length > 160 ? `${text.slice(0, 159)}…` : text;
  return {
    title: spec.question,
    description,
    openGraph: { title: spec.question, description, type: "website" },
    twitter: { card: "summary_large_image", title: spec.question, description },
  };
}

export default async function MarketPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id || !getMarket(id)) notFound();
  const initial = (await getMarketView(id).catch(() => null)) ?? undefined;
  return <MarketClient marketId={id} initial={initial} />;
}
