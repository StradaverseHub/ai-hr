# PERKESO logo for Borang 8A, Borang 8B, the EIS (SIP) schedule, SIP 2 and SIP 2A

Board item b8b9972e asks for the official PERKESO logo on the drawn PERKESO
forms. `lib/agency-logo.ts` draws it from this file:

    assets/perkeso/perkeso-logo.png

## Where this file comes from (1 December 2026)

- Source: PERKESO's own blank Borang 8A, published on PERKESO's website,
  https://www.perkeso.gov.my/images/borang/Borang%208A/Borang8A.pdf
  (59,661 bytes, two A4 pages, producer "doPDF Ver 7.3", created 1 July 2013,
  SHA-256
  816d2fbfe99b972398c801fb7c060c47c3fe2cbe9b7510328fcccb0ada4d58de).
- Retrieved: 1 December 2026, by the owner, who authorised its use.
- What was done: the logo is the image PERKESO embeds on page 1 of that file
  (PDF object 7, 92 x 92 px, RGB, 8 bits). It was extracted unchanged with
  `pdfimages -png` and committed as it came out. Nothing was traced, redrawn,
  recoloured, cropped or resized. It is a non-interlaced RGB PNG, 92 x 92 px.
- This file's SHA-256:
  4e1a74e079b3f2841e2522823768ea2c24ae64fc396a4efc38a79c544721884a

The same 92 x 92 image (same SHA-256 after extraction) is embedded in the
Borang 8A and Borang 8B files the reporter attached to the board item. PERKESO
prints it 46.08 pt square at the top left of page 1 (144 ppi). The forms print
it at that same size, so it looks as it does on PERKESO's own form.

The vendor logo inside the reporter's SIP contribution sample is not used.
That sample is another payroll system's report and contains real personal data.

## Other PERKESO files read for the layouts (not committed)

Retrieved by the owner on 1 December 2026 and used only to measure the forms:

- Borang SIP 2 (Borang Pendaftaran Pekerja),
  https://www.perkeso.gov.my/images/borang2017/Borang_SIP/Borang_SIP_2-Borang_Pendaftaran_Pekerja.pdf
  (256,845 bytes, SHA-256
  48354872981b0fe3c621af6f3e0e14a52ef6f21c2dcce0b89734d42e93189d8b).
- Borang SIP 2A (Borang Pemberitahuan Pekerja),
  https://www.perkeso.gov.my/images/borang2017/Borang_SIP/Borang_SIP_2A_-_Borang_Pemberitahuan_Pekerja.pdf
  (207,163 bytes, SHA-256
  abe6c61b1c4d3b81f3f39d719acac6071ca708bb2abe72ae152c17cbcbc5ad5e).

## Requirements for a replacement

A larger official copy from PERKESO can replace this file with no code change:

- An official PERKESO file, from PERKESO's own published material or supplied
  by PERKESO. Update the source, retrieval date and SHA-256 above when you
  replace it.
- PNG format. RGB or RGBA; a transparent or white background. Not interlaced.
- The shorter side must be at least 92 px. The logo prints about 0.64 inch
  across, so 92 px is about 144 dpi, which is how PERKESO prints it.
- Any aspect ratio. The renderers fit the logo into its box and keep its
  proportions, so it is never stretched.

A file that is missing, is not a PNG, or is smaller than 92 px on its shorter
side is not drawn. The server log then says why. Every form is laid out the
same way with or without the logo. The KWSP forms do not read this file.
