import type { OpenClawConfig } from "../config/types.openclaw.js";
import { scrubDoctorErrorMessage } from "./doctor-error-message.js";
import { listHealthChecks } from "./health-check-registry.js";
import { normalizeHealthCheckDetectionOutput } from "./health-checks.js";
import type {
  HealthCheck,
  HealthFinding,
  HealthPresentationNote,
  HealthRepairContext,
  HealthRepairDiff,
  HealthRepairEffect,
} from "./health-checks.js";

export interface DoctorRepairRunOptions {
  readonly checks?: readonly HealthCheck[];
  readonly dryRun?: boolean;
  readonly diff?: boolean;
}

export interface DoctorRepairRunResult {
  readonly config: OpenClawConfig;
  readonly findings: readonly HealthFinding[];
  readonly detectionNotes: readonly HealthPresentationNote[];
  readonly remainingFindings: readonly HealthFinding[];
  readonly changes: readonly string[];
  readonly warnings: readonly string[];
  readonly repairNotes: readonly HealthPresentationNote[];
  readonly diffs: readonly HealthRepairDiff[];
  readonly effects: readonly HealthRepairEffect[];
  readonly checksRun: number;
  readonly checksRepaired: number;
  readonly checksValidated: number;
}

export async function runDoctorHealthRepairs(
  ctx: HealthRepairContext,
  opts: DoctorRepairRunOptions = {},
): Promise<DoctorRepairRunResult> {
  const checks = opts.checks ?? listHealthChecks();
  const findings: HealthFinding[] = [];
  const detectionNotes: HealthPresentationNote[] = [];
  const remainingFindings: HealthFinding[] = [];
  const changes: string[] = [];
  const warnings: string[] = [];
  const repairNotes: HealthPresentationNote[] = [];
  const diffs: HealthRepairDiff[] = [];
  const effects: HealthRepairEffect[] = [];
  let cfg = ctx.cfg;
  let checksRepaired = 0;
  let checksValidated = 0;

  for (const check of checks) {
    const detectCtx: HealthRepairContext = { ...ctx, cfg };
    let checkFindings: readonly HealthFinding[];
    try {
      const detection = normalizeHealthCheckDetectionOutput(await check.detect(detectCtx));
      checkFindings = detection.findings;
      detectionNotes.push(...(detection.notes ?? []));
    } catch (err) {
      warnings.push(`${check.id} detect failed: ${scrubDoctorErrorMessage(err)}`);
      continue;
    }
    findings.push(...checkFindings);
    if (checkFindings.length === 0 || check.repair === undefined) {
      continue;
    }

    try {
      const result = await check.repair(
        {
          ...ctx,
          cfg,
          dryRun: opts.dryRun === true,
          diff: opts.diff === true,
          doctor: {
            ...ctx.doctor,
            repairNote: async (note) => {
              await ctx.doctor?.repairNote?.(note);
            },
          },
        },
        checkFindings,
      );
      warnings.push(...(result.warnings ?? []));
      repairNotes.push(...(result.notes ?? []));
      diffs.push(...(result.diffs ?? []));
      effects.push(...(result.effects ?? []));
      const status = result.status ?? "repaired";
      if (status !== "repaired") {
        warnings.push(`${check.id} repair ${status}${result.reason ? `: ${result.reason}` : ""}`);
        continue;
      }
      if (result.config !== undefined && opts.dryRun !== true) {
        cfg = result.config;
      }
      changes.push(...result.changes);
      checksRepaired++;
      if (opts.dryRun === true) {
        continue;
      }
      try {
        const validation = normalizeHealthCheckDetectionOutput(
          await check.detect({ ...ctx, cfg }, createValidationScope(checkFindings)),
        );
        const validationFindings = validation.findings;
        remainingFindings.push(...validationFindings);
        checksValidated++;
        if (validationFindings.length > 0) {
          warnings.push(`${check.id} repair left ${validationFindings.length} finding(s)`);
        }
      } catch (err) {
        warnings.push(`${check.id} validation failed: ${scrubDoctorErrorMessage(err)}`);
      }
    } catch (err) {
      warnings.push(`${check.id} repair failed: ${scrubDoctorErrorMessage(err)}`);
    }
  }

  return {
    config: cfg,
    findings,
    detectionNotes,
    remainingFindings,
    changes,
    warnings,
    repairNotes,
    diffs,
    effects,
    checksRun: checks.length,
    checksRepaired,
    checksValidated,
  };
}

function createValidationScope(findings: readonly HealthFinding[]) {
  return {
    findings,
    paths: uniqueDefined(findings.map((finding) => finding.path)),
    ocPaths: uniqueDefined(findings.map((finding) => finding.ocPath)),
  };
}

function uniqueDefined(values: readonly (string | undefined)[]): readonly string[] {
  return [...new Set(values.filter((value): value is string => value !== undefined))];
}
