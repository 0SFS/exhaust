import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { f135ExhaustOpticalData as profile } from "@0sfs/f135/generated/f135ExhaustOpticalData";
import {
  evaluateEngineGasOptics, interpolateAbsoluteEmission, sampleGasSpatialBasis,
  type EngineGasOpticalData, type EngineGasOpticalInputs, type EngineGasSpatialData,
} from "../src/engineGasOptics";
import { engineReactionTemperaturePdf, sampleEngineReactionParcel } from "../src/engineReactionEmission";

const legacy = JSON.parse(readFileSync(new URL("../../F135/validation/evidence/aircraft/f35b/plume-spatial-2026-10-06/spatial-optics/source-0-f135-exhaust-lut.manifest.json.txt", import.meta.url), "utf8")).profile as { gasEmission: EngineGasOpticalData };

/** The point-by-point basis interpolation before the field located its axes once. */
function referenceBasis(data: EngineGasSpatialData, axialRadii: number, radialFraction: number): number[] {
  if (!Number.isFinite(axialRadii) || !Number.isFinite(radialFraction) || axialRadii < 0
    || axialRadii > data.axialRadiusRange[1] || radialFraction < 0 || radialFraction > 1) return [0, 0, 0, 0];
  const x = axialRadii / data.axialRadiusRange[1] * (data.width - 1), y = radialFraction * (data.height - 1);
  const x0 = Math.floor(x), x1 = Math.min(data.width - 1, x0 + 1), y0 = Math.floor(y), y1 = Math.min(data.height - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  return [0, 1, 2, 3].map(c => (1 - fy) * ((1 - fx) * data.basisSamples[y0 * data.width + x0]![c]!
    + fx * data.basisSamples[y0 * data.width + x1]![c]!)
    + fy * ((1 - fx) * data.basisSamples[y1 * data.width + x0]![c]! + fx * data.basisSamples[y1 * data.width + x1]![c]!));
}

function same(actual: number, expected: number, node: string): void {
  if (!Object.is(actual, expected)) expect.fail(`${node}: ${actual} vs ${expected}`);
}

it("interpolates every basis channel as the point-by-point reference, including the domain edges", () => {
  const spatial = profile.gasEmission.spatialField!;
  for (const axial of [-Infinity, -1, -0, 0, 0.01, 1, 13.23, spatial.axialRadiusRange[1], spatial.axialRadiusRange[1] + 1e-6, Infinity, NaN]) {
    for (const radial of [-1, -0, 0, 0.01, 0.12345, 0.5, 0.99999, 1, 1.01, NaN]) {
      const expected = referenceBasis(spatial, axial, radial);
      sampleGasSpatialBasis(spatial, axial, radial).forEach((value, c) => same(value, expected[c]!, `basis ${axial},${radial},${c}`));
    }
  }
});

it("keeps every node's temperature, emission and absorption equal to uncached point sampling", () => {
  // The same hot temperature appears on both sides of a cold-only node.
  // Copying the cold sample into hot scratch must also change its cache stamp.
  const repeated = { gasEmission: { ...profile.gasEmission, spatialField: {
    ...profile.gasEmission.spatialField!, width: 8, height: 8, axialRadiusRange: [0, 7] as const,
    basisSamples: Array.from({ length: 64 }, (_, index) => [index % 2 === 0 ? 1 : 0, 1, 0.1, 0.1] as const),
  } } };
  let nodes = 0;
  for (const source of [profile, legacy, repeated]) {
    const data = source.gasEmission;
    const spatial = data.spatialField!;
    for (const [width, height] of [[8, 8], [17, 13], [64, 32]]) {
      for (const reacting of [false, true]) for (const explicitDomain of [false, true]) {
        const input: EngineGasOpticalInputs = {
          temperatureKelvin: reacting ? 1800 : 1200, ambientTemperatureKelvin: 288.15,
          upstreamGasTemperatureKelvin: reacting ? 1000 : undefined, ambientPressurePascal: 101325,
          augmentation: reacting, fuelFlowKgPerSecond: 3, afterburnerBurnedFuelFlowKgPerSecond: reacting ? 1 : 0,
          radiusMeters: source === repeated ? 1 : 0.61, lengthMeters: source === repeated ? 7 : 6,
          axialSamples: width!, radialSamples: height!,
          ...(explicitDomain ? { flowDomain: { axialDistanceRangeMeters: [-2, 40] as const, sections: [
            { distanceMeters: -2, radiusMeters: 0.8, innerRadiusMeters: 0.3, areaFactor: 0.9 },
            { distanceMeters: 0, radiusMeters: 0.61 }, { distanceMeters: 40, radiusMeters: 2 },
          ] } } : {}),
        };
        const result = evaluateEngineGasOptics(source, input);
        expect(result.valid).toBe(true);
        const field = result.field!;
        const [start, end] = field.axialDistanceRangeMeters;
        const parcelData = data.model === "imposed-gas-bath-v2" ? data.reactionParcel : undefined;
        const parcel = parcelData && input.upstreamGasTemperatureKelvin !== undefined
          ? sampleEngineReactionParcel(parcelData, input.upstreamGasTemperatureKelvin, input.ambientPressurePascal! * parcelData.pressureToAmbientRatio) : undefined;
        const parcelActive = Boolean(parcel && input.afterburnerBurnedFuelFlowKgPerSecond! > 0);
        const table = data.particleSpectrum?.xyz ?? spatial.blackbodyXyz;
        for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
          const node = y * field.width + x;
          const distance = start + x / (field.width - 1) * (end - start);
          const basis = referenceBasis(spatial, Math.max(0, distance) / input.radiusMeters, y / (field.height - 1));
          const ambient = input.ambientTemperatureKelvin!;
          const kelvin = ambient + (result.sourceBoundaryTemperatureKelvin - ambient) * basis[0]!;
          const cold = ambient + ((input.upstreamGasTemperatureKelvin ?? result.sourceBoundaryTemperatureKelvin) - ambient) * basis[0]!;
          const hot = ambient + ((parcel?.productTemperatureKelvin ?? result.sourceBoundaryTemperatureKelvin) - ambient) * basis[0]!;
          const pdf = parcelActive ? engineReactionTemperaturePdf(kelvin, cold, hot, Math.exp(-Math.max(0, distance) / parcelData!.varianceMixingLengthMeters)) : undefined;
          const fraction = pdf?.hotVolumeFraction ?? 0;
          const coldXyz = interpolateAbsoluteEmission(table, pdf?.coldKelvin ?? kelvin) ?? [0, 0, 0];
          const hotXyz = fraction > 0 ? interpolateAbsoluteEmission(table, pdf?.hotKelvin ?? kelvin) ?? [0, 0, 0] : coldXyz;
          const xyz = coldXyz.map((value, c) => value * (1 - fraction) + hotXyz[c]! * fraction);
          const rgb = [
            3.2404542 * xyz[0]! - 1.5371385 * xyz[1]! - 0.4985314 * xyz[2]!,
            -0.969266 * xyz[0]! + 1.8760108 * xyz[1]! + 0.041556 * xyz[2]!,
            0.0556434 * xyz[0]! - 0.2040259 * xyz[1]! + 1.0572252 * xyz[2]!,
          ];
          same(field.particleTemperatureKelvin[node]!, kelvin, `temperature ${node}`);
          rgb.forEach((value, c) => same(field.particleSourceRgbCdPerM3[node * 3 + c]!, basis[1]! * value * result.absorptionPerMeter, `emission ${node}:${c}`));
          same(field.rgba[node * 4 + 3]!, Math.fround(Math.fround(basis[1]!) * result.absorptionPerMeter), `absorption ${node}`);
          nodes++;
        }
      }
    }
  }
  expect(nodes).toBeGreaterThan(18_000);
});
