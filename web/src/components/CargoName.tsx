import type { CargoLore } from "../types";

export function CargoName({ cargo, showProducer = false }: { cargo: CargoLore; showProducer?: boolean }) {
  const producer = [cargo.manufacturer, cargo.designation].filter(Boolean).join(" · ");
  const title = [cargo.description, showProducer ? "" : producer].filter(Boolean).join("\n");
  return <span title={title}>
    {cargo.label}{showProducer && producer && <> ({producer})</>}
  </span>;
}
