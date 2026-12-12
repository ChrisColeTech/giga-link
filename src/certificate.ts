import { generate } from "selfsigned";

export async function certificate(): Promise<{ cert: string; key: string }> {
  const { cert, private: key } = await generate(
    [{ name: "commonName", value: "giga-link.local" }],
    {
      algorithm: "sha256",
      keySize: 2048,
      notAfterDate: new Date(Date.now() + 365 * 86400000),
      extensions: [
        { name: "basicConstraints", cA: false },
        { name: "subjectAltName", altNames: [{ type: 2, value: "giga-link.local" }] },
      ],
    },
  );
  return { cert, key };
}
