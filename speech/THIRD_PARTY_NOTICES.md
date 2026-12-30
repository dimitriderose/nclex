# Third-party notices for the speech service

The service's own code is MIT, like the rest of this repository. Its image is built from the
components below, none of which is GPL.

| Component | Used for | Source | Licence |
| --- | --- | --- | --- |
| Kokoro-82M model and voices (`af_heart`, `af_bella`, `bf_emma`, `am_michael`), by hexgrad | Speech synthesis | https://huggingface.co/hexgrad/Kokoro-82M | Apache-2.0 |
| ONNX export of that model and voices (int8), from the kokoro-onnx project's `model-files-v1.0` release | Downloaded when the image is built | https://github.com/thewh1teagle/kokoro-onnx | Apache-2.0 (model) |
| Phoneme vocabulary (`src/vocab.json`), from Kokoro's `config.json` | Model input | https://huggingface.co/hexgrad/Kokoro-82M | Apache-2.0 |
| misaki, by hexgrad (pronunciation rules and dictionaries, through misaki-js) | Text to phonemes | https://github.com/hexgrad/misaki | Apache-2.0 |
| misaki-js 0.2.0, by Crealika | Text to phonemes | https://github.com/CrealikaCom/misaki-js | Apache-2.0 |
| ONNX Runtime (`onnxruntime-node`), by Microsoft | Runs the model | https://github.com/microsoft/onnxruntime | MIT |
| LAME (Debian package `lame`) | MP3 encoding, run as a separate program | https://lame.sourceforge.io | LGPL-2.0-or-later |

misaki-js carries data of its own, listed in `node_modules/misaki-js/THIRD_PARTY_NOTICES.md`:
dictionaries and fallback weights (Apache-2.0), tokenizer rules exported from spaCy (MIT) and a
tagger its authors trained (Apache-2.0).

Each npm package keeps its licence in `node_modules/`, and Debian packages keep theirs in
`/usr/share/doc/<package>/copyright` inside the image.
