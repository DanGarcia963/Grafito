"use client";
import { API_URL, apiFetch } from "@/utils/api";
import { useRef, useState, useEffect } from "react";

export default function Documento({
  datos,
}: {
  datos: Record<string, string>;
}) {
  const [adjunto, adjuntar] = useState<File>();
  const [pdf, setPdf] = useState<File>(),
    [url, setUrl] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  const [campos, setCampos] = useState<string[]>([]),
    [rellenar, setRellenar] = useState(false);
  const png = useRef<HTMLInputElement>(null),
    cert = useRef<HTMLInputElement>(null),
    clave = useRef<HTMLInputElement>(null),
    campo = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!pdf) return;
    const u = URL.createObjectURL(pdf);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [pdf]);
  async function preparar(file: File, llenar = false) {
    lock(true);
    fail("");
    try {
      if (file.size > 10485760) throw Error("Máximo 10 MB.");
      const { PDFDocument, PDFSignature, PDFTextField, PDFName } =
        await import("pdf-lib");
      const doc = await PDFDocument.load(await file.arrayBuffer());
      const form = doc.getForm(),
        fields = form.getFields();
      const firmas = fields.filter((f) => f instanceof PDFSignature);
      const firmado =
        firmas.some((f) => f.acroField.dict.has(PDFName.of("V"))) ||
        /\/ByteRange\s*\[/.test(
          new TextDecoder().decode(await file.arrayBuffer()),
        );
      setCampos(
        firmas
          .filter((f) => !f.acroField.dict.has(PDFName.of("V")))
          .map((f) => f.getName()),
      );
      setRellenar(!firmado);
      if (llenar) {
        if (firmado) throw Error("No se puede reescribir un PDF firmado.");
        let n = 0;
        for (const f of fields)
          if (f instanceof PDFTextField) {
            const valor = datos[f.getName().trim().toLowerCase()];
            if (valor && !f.getText()) {
              f.setText(valor);
              n++;
            }
          }
        if (!n)
          throw Error(
            "No hay campos vacíos compatibles con los nombres de la plantilla.",
          );
        file = new File([new Uint8Array(await doc.save())], "manifiesto.pdf", {
          type: "application/pdf",
        });
      }
      setPdf(file);
    } catch (e) {
      fail(e instanceof Error ? e.message : "PDF inválido");
    } finally {
      lock(false);
    }
  }
  async function firmar(digital: boolean) {
    if (!pdf) return;
    lock(true);
    fail("");
    try {
      const fieldName = campo.current?.value;
      if (!fieldName) throw Error("Selecciona un campo de firma disponible.");
      let bytes: Uint8Array;
      if (digital) {
        const file = cert.current?.files?.[0];
        if (!file) throw Error("Selecciona el certificado.");
        const { PDF, P12Signer } = await import("@libpdf/core");
        const doc = await PDF.load(new Uint8Array(await pdf.arrayBuffer()));
        const signer = await P12Signer.create(
          new Uint8Array(await file.arrayBuffer()),
          clave.current!.value,
        );
        bytes = (
          await doc.sign({
            signer,
            fieldName,
            reason: "Conformidad con el manifiesto",
          })
        ).bytes;
      } else {
        const file = png.current?.files?.[0];
        if (!rellenar || !file || file.size > 2000000)
          throw Error(
            "Selecciona un PNG de hasta 2 MB antes de aplicar certificados.",
          );
        const { PDFDocument } = await import("pdf-lib");
        const doc = await PDFDocument.load(await pdf.arrayBuffer());
        const field = doc.getForm().getSignature(fieldName);
        const widget = field.acroField.getWidgets()[0];
        const page =
          doc.getPages().find((p) => p.ref === widget.P()) ??
          (doc.getPageCount() === 1 ? doc.getPage(0) : null);
        if (!page) throw Error("No se pudo determinar la página.");
        const r = widget.getRectangle(),
          img = await doc.embedPng(await file.arrayBuffer());
        const size = img.scaleToFit(r.width, r.height);
        doc.getForm().removeField(field);
        page.drawImage(img, {
          ...size,
          x: r.x + (r.width - size.width) / 2,
          y: r.y + (r.height - size.height) / 2,
        });
        bytes = await doc.save();
      }
      await preparar(
        new File([new Uint8Array(bytes)], "manifiesto-firmado.pdf", {
          type: "application/pdf",
        }),
      );
    } catch (e) {
      fail(
        digital
          ? "No se pudo firmar. Revisa certificado, contraseña y campo."
          : String(e),
      );
    } finally {
      lock(false);
      if (clave.current) clave.current.value = "";
      if (cert.current) cert.current.value = "";
      if (png.current) png.current.value = "";
    }
  }
  return (
    <fieldset
      disabled={busy}
      className="grid gap-3 border border-slate-600 rounded-lg p-3 text-sm"
    >
      <legend>Preparar PDF de UST</legend>
      <button
        type="button"
        className="rounded bg-cyan-800 p-2"
        onClick={async () => {
          lock(true);
          fail("");
          try {
            const r = await apiFetch(
              API_URL + "/api/manifiestos/plantilla-ust",
            );
            if (!r.ok) throw Error();
            await preparar(
              new File([await r.blob()], "UST.pdf", {
                type: "application/pdf",
              }),
              true,
            );
          } catch {
            fail("No se pudo obtener la plantilla.");
          } finally {
            lock(false);
          }
        }}
      >
        Generar PDF con plantilla UST
      </button>
      <label>
        Plantilla rellenable o PDF en proceso
        <input
          className="field"
          type="file"
          accept=".pdf"
          onChange={(e) => {
            setPdf(undefined);
            const file = e.target.files?.[0];
            if (file) void preparar(file);
          }}
        />
      </label>
      {pdf && (
        <>
          {rellenar && (
            <button type="button" onClick={() => preparar(pdf, true)}>
              Completar campos vacíos con datos de Grafito
            </button>
          )}
          <iframe
            title="Revisar manifiesto"
            src={url}
            className="w-full h-80"
          />
          {campos.length > 0 && (
            <>
              <label>
                Campo de firma
                <select ref={campo} className="field">
                  {campos.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              {rellenar && (
                <>
                  <label>
                    Firma visual PNG · sin certificado
                    <input
                      className="field"
                      ref={png}
                      type="file"
                      accept="image/png"
                    />
                  </label>
                  <button type="button" onClick={() => firmar(false)}>
                    Colocar mi imagen
                  </button>
                </>
              )}
              <label>
                Certificado personal (.p12, .pfx)
                <input
                  className="field"
                  ref={cert}
                  type="file"
                  accept=".p12,.pfx"
                />
              </label>
              <input
                placeholder="Contraseña del certificado"
                className="field"
                type="password"
                autoComplete="off"
                ref={clave}
              />
              <button type="button" onClick={() => firmar(true)}>
                Firmar con mi certificado en este dispositivo
              </button>
            </>
          )}
          <a className="text-cyan-300" href={url} download={pdf.name}>
            Descargar versión actual
          </a>
          <button
            type="button"
            className="bg-teal-800 rounded p-2"
            onClick={(e) => {
              const input = e.currentTarget.form?.elements.namedItem(
                "documento_manifiesto",
              );
              if (input instanceof HTMLInputElement) {
                const files = new DataTransfer();
                files.items.add(pdf);
                input.files = files.files;
                adjuntar(pdf);
              }
            }}
          >
            Adjuntar esta versión al resguardo
          </button>
          {adjunto && (
            <p>
              {adjunto === pdf
                ? "Versión adjuntada. Confirma el resguardo abajo."
                : "Hay una versión anterior adjuntada. Actualiza el archivo antes de confirmar."}
            </p>
          )}
          <p>
            Aplica las imágenes antes de los certificados. Revisa el resultado,
            adjunta la versión definitiva para resguardarlo.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
