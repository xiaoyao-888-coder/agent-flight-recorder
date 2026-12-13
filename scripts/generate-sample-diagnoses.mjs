// Generate the precomputed example AI diagnoses for the 3 sample traces,
// using the real Bedrock model. Guests see these without signing in.
// Usage: AWS_REGION=ap-southeast-2 npx tsx scripts/generate-sample-diagnoses.mjs
// Writes lib/sample-diagnoses.json. Re-run only when samples or the prompt change.
import { writeFileSync } from "node:fs";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { generateText } from "ai";
import { SAMPLE_TRACES } from "../lib/samples.ts";
import { analyzeTrace } from "../lib/findings.ts";
import {
  buildDiagnosisPrompt,
  diagnosisCostUsd,
  parseDiagnosisResponse,
  DIAGNOSIS_SYSTEM_PROMPT,
} from "../lib/diagnosis.ts";

const region = process.env.AWS_REGION ?? "ap-southeast-2";
const modelId = "amazon.nova-lite-v1:0";
const bedrock = createAmazonBedrock({
  region,
  credentialProvider: fromNodeProviderChain(),
});

const out = {};
for (const trace of SAMPLE_TRACES) {
  const prompt = buildDiagnosisPrompt(trace, analyzeTrace(trace));
  let diagnosis = null;
  let usage;
  for (let attempt = 1; attempt <= 3 && !diagnosis; attempt += 1) {
    const res = await generateText({
      model: bedrock(modelId),
      instructions: DIAGNOSIS_SYSTEM_PROMPT,
      prompt,
      temperature: 0.2,
      maxOutputTokens: 800,
    });
    usage = res.usage;
    diagnosis = parseDiagnosisResponse(res.text, trace.steps.length);
    if (!diagnosis) console.warn(`${trace.id}: attempt ${attempt} unparseable, retrying`);
  }
  if (!diagnosis) throw new Error(`could not generate diagnosis for ${trace.id}`);
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  out[trace.id] = {
    diagnosis,
    model: modelId,
    inputTokens,
    outputTokens,
    costUsd: diagnosisCostUsd(inputTokens, outputTokens),
    example: true,
  };
  console.log(
    `${trace.id}: confidence=${diagnosis.confidence} evidence=${diagnosis.evidence.length} ` +
      `tokens=${inputTokens}/${outputTokens} cost=$${out[trace.id].costUsd.toFixed(6)}`,
  );
}

writeFileSync(
  new URL("../lib/sample-diagnoses.json", import.meta.url),
  JSON.stringify(out, null, 2) + "\n",
);
console.log("wrote lib/sample-diagnoses.json");
