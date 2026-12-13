/*
 * The synthetic cases of the public demo. The data is generated at build
 * time by scripts/build-demo-data.mjs with the REAL review layer
 * (review/index.mjs) and checked for drift by `npm test`; never edit
 * cases.generated.json by hand.
 */
import type { JobStatusResponse } from "../api";
import data from "@/lib/demo/cases.generated.json";

export interface DemoCase {
  id: string;
  title: string;
  /** eval/cases.json category: normal | incomplete | inconsistent | adversarial */
  category: string;
  model_behaviour: string;
  /** Where the synthetic input came from (repository path). */
  source: string;
  demonstrates: string;
  /** Exactly what GET /api/jobs/:id returns for the finished job. */
  job: JobStatusResponse;
}

// The JSON's inferred literal types are wider than the API's unions
// (e.g. status: string); the generator writes the API's exact shape.
export const DEMO_CASES: readonly DemoCase[] = data.cases as unknown as DemoCase[];

export function findDemoCase(id: string): DemoCase | null {
  return DEMO_CASES.find((c) => c.id === id) ?? null;
}
