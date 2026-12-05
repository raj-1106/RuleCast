import { peekGlobalStats } from "@/lib/globalStats";
import StatsClient from "./StatsClient";

export const dynamic = "force-dynamic";

export default function StatsPage() {
  return <StatsClient initial={peekGlobalStats() ?? undefined} />;
}
