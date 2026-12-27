export interface WebGpuComputeFeatures {
  readonly shaderF16Supported: boolean;
  readonly subgroupsSupported: boolean;
  readonly timestampQuerySupported: boolean;
  readonly multiDrawIndirectSupported: boolean;
  readonly ssgiSupported: boolean;
  readonly shaderF16Enabled: boolean;
  readonly subgroupsEnabled: boolean;
  readonly timestampQueryEnabled: boolean;
  readonly multiDrawIndirectEnabled: boolean;
  readonly subgroupMinSize: number;
  readonly subgroupMaxSize: number;
}

export function resolveWebGpuComputeFeatures(
  device: any,
  adapterInfo?: { subgroupMinSize?: number; subgroupMaxSize?: number } | null,
): WebGpuComputeFeatures {
  const params = new URLSearchParams(location.search);
  const f16Flag = params.get("f16");
  const subgroupsFlag = params.get("subgroups");
  const timerFlag = params.get("gpuTimer");
  const mdiFlag = params.get("mdi");

  const has = (name: string) => Boolean(device?.features?.has?.(name));
  const shaderF16Supported = has("shader-f16");
  const subgroupsSupported = has("subgroups");
  const timestampQuerySupported = has("timestamp-query");
  const multiDrawIndirectSupported = has("chromium-experimental-multi-draw-indirect");
  const ssgiSupported = has("rg11b10ufloat-renderable");

  return {
    shaderF16Supported,
    subgroupsSupported,
    timestampQuerySupported,
    multiDrawIndirectSupported,
    ssgiSupported,
    shaderF16Enabled: shaderF16Supported && f16Flag !== "off" && f16Flag !== "0",
    subgroupsEnabled: subgroupsSupported && subgroupsFlag !== "off" && subgroupsFlag !== "0",
    timestampQueryEnabled: timestampQuerySupported && timerFlag !== "off" && timerFlag !== "0",
    multiDrawIndirectEnabled: multiDrawIndirectSupported && mdiFlag !== "off" && mdiFlag !== "0",
    subgroupMinSize: Number(adapterInfo?.subgroupMinSize ?? 32),
    subgroupMaxSize: Number(adapterInfo?.subgroupMaxSize ?? 64),
  };
}
