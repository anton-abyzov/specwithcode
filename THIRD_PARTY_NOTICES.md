# Third-party notices

SpecWithCode is an independently maintained product, released under the MIT License in [LICENSE](LICENSE). Third-party code and assets keep their own licenses and notices, listed below.

## MIT-licensed portions

Portions of this software carry the following notice, kept verbatim. It is a license notice, not a statement of affiliation or endorsement.

MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Linux voice

The Linux app bundles `whisper-cli` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT License, Copyright (c) 2023-2026 The ggml authors), built from tag `v1.9.5`. The license text is in that repository's `LICENSE` file.

With the user's consent, the app downloads these on first use. They are not distributed with SpecWithCode and keep their own terms:

- the OpenAI Whisper `small` model in ggml form (MIT License), from `huggingface.co/ggerganov/whisper.cpp`;
- [Piper](https://github.com/rhasspy/piper) 2023.11.14-2 (MIT License), whose archive includes eSpeak NG (GPL-3.0-or-later) and ONNX Runtime (MIT License);
- the Piper voice `en_US-lessac-medium`, from `huggingface.co/rhasspy/piper-voices`, under the terms in its model card.

## Mac local speech

When the macOS app is built with local speech, which is off by default, the Persi Jarvis helper (`persi-live-control`) on Apple silicon statically links [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache License 2.0, Copyright (c) 2023 Xiaomi Corporation) from the release `v2.0.4` static library for macOS arm64, unchanged, with its C header at tag `v2.0.4`. That library includes:

- [ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.28.2 (MIT License, Copyright (c) Microsoft Corporation), whose full third-party notices are in that repository's `ThirdPartyNotices.txt`, with these parts compiled into it at the versions its `cmake/deps.txt` pins:
  - [Protocol Buffers](https://github.com/protocolbuffers/protobuf) 21.12 (BSD-3-Clause, Copyright 2008 Google Inc.);
  - [RE2](https://github.com/google/re2) 2024-07-02 (BSD-3-Clause, Copyright (c) 2009 The RE2 Authors);
  - [Abseil](https://github.com/abseil/abseil-cpp) 20250814.0 (Apache License 2.0, Copyright The Abseil Authors);
  - [FlatBuffers](https://github.com/google/flatbuffers) 23.5.26 (Apache License 2.0, Copyright 2014 Google Inc.);
  - [ONNX](https://github.com/onnx/onnx) 1.22.0 (Apache License 2.0, Copyright (c) ONNX Project Contributors);
  - [GSL](https://github.com/microsoft/GSL) 4.2.1 (MIT License, Copyright (c) 2015 Microsoft Corporation);
  - [SafeInt](https://github.com/dcleblanc/SafeInt) 3.0.28 (MIT License, Copyright (c) 2018 Microsoft);
  - [date](https://github.com/HowardHinnant/date) 3.0.1 (MIT License, Copyright (c) 2015, 2016, 2017 Howard Hinnant and the other authors named in `date.h`);
  - [Boost.Mp11](https://github.com/boostorg/mp11) 1.82.0 (Boost Software License 1.0, Copyright 2015 Peter Dimov), header-only;
- [kaldi-native-fbank](https://github.com/csukuangfj/kaldi-native-fbank), [kaldi-native-io](https://github.com/csukuangfj/kaldi-native-io), [kaldi-decoder](https://github.com/k2-fsa/kaldi-decoder), [kaldi-hmm-gmm](https://github.com/csukuangfj/kaldi-hmm-gmm) and [kaldifst](https://github.com/k2-fsa/kaldifst) (Apache License 2.0, copyright held by their authors as recorded in each repository);
- [OpenFst](https://github.com/csukuangfj/openfst) 1.8.5 (Apache License 2.0, Copyright 2005-2024 Google LLC);
- [ssentencepiece](https://github.com/pkufool/simple-sentencepiece) 0.7 (Apache License 2.0);
- [KISS FFT](https://github.com/mborgerding/kissfft) (BSD-3-Clause, Copyright (c) 2003-2010 Mark Borgerding);
- [utf8proc](https://github.com/JuliaStrings/utf8proc) 2.12.0 (MIT License, Copyright (c) 2014-2021 Steven G. Johnson, Jiahao Chen, Tony Kelman, Jonas Fonseca and other contributors, and Copyright (c) 2009, 2013 Public Software Group e. V.), with Unicode data under the Unicode license in its `LICENSE.md`;
- [JSON for Modern C++](https://github.com/nlohmann/json) 3.12.0 (MIT License, Copyright (c) 2013-2026 Niels Lohmann);
- [hclust-cpp](https://github.com/cdalitz/hclust-cpp) (BSD-2-Clause, Copyright (c) 2011 Daniel Müllner and 2018 Christoph Dalitz);
- [Eigen](https://gitlab.com/libeigen/eigen) 5.0.1 (Mozilla Public License 2.0), whose source is available from that repository.

Each license text is in its repository's `LICENSE` or `COPYING` file; the Apache License 2.0, MIT, BSD-3-Clause, BSD-2-Clause, Mozilla Public License 2.0 and Boost Software License 1.0 texts for these parts, with their copyright lines, are also in Settings, under open source licenses. The Intel macOS app does not include them.

With the user's consent, the app downloads this model when the user chooses local speech. It is not distributed with Persi and keeps its own terms:

- NVIDIA [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (`nvidia/parakeet-tdt-0.6b-v3`), by NVIDIA, under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/) (CC BY 4.0). The app uses a changed form: the ONNX int8 conversion published by the sherpa-onnx project, `huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`, at revision `47ae16ffe8296c615b38407145d645adf5f9e8c0`.

## Whiteboards

The whiteboard editor embeds [Excalidraw](https://github.com/excalidraw/excalidraw) `@excalidraw/excalidraw` 0.18.0-dabd83c (MIT License, Copyright (c) 2020 Excalidraw), with its bundled fonts served from the app, and the packages it depends on, among them the [Radix UI primitives](https://github.com/radix-ui/primitives) (MIT License, Copyright (c) 2022 WorkOS) and [CodeMirror](https://github.com/codemirror/dev) (MIT License, Copyright (C) 2018-2021 by Marijn Haverbeke and others). Each license text is in its repository's `LICENSE` file; the full list of bundled packages and their notices is in Settings, under open source licenses.

## Phone diagrams

The iPhone, iPad and Android apps bundle the browser build of [Mermaid](https://github.com/mermaid-js/mermaid) `mermaid` 11.17.2 (MIT License, Copyright (c) 2014 - 2022 Knut Sveidqvist), unchanged, to draw diagrams on the device with no network. Its license text ships beside it (`apps/ios/SWCKit/Sources/Weave/Resources/Mermaid/MERMAID-LICENSE.txt`), and the notices of the packages it bundles stay inside the file. The Android build copies that same file and license into its assets (`assets/mermaid/`), so both apps ship one version.

## Android pictures

The Android app loads pictures in replies with [Coil](https://github.com/coil-kt/coil) `io.coil-kt.coil3:coil-compose` and `coil-network-okhttp` 3.3.0 (Apache License 2.0, Copyright 2025 Coil Contributors). The license text is in the repository's `LICENSE.txt`; the app lists it in Settings, under open-source licenses.

## Android notifications

The Android app bundles [Firebase Cloud Messaging](https://github.com/firebase/firebase-android-sdk) `com.google.firebase:firebase-messaging` 26.0.2 and the Firebase libraries it depends on (Apache License 2.0, Copyright Google LLC), and through them Google Play services (`play-services-base`, `play-services-basement`, `play-services-cloud-messaging`, `play-services-tasks`, `play-services-stats`) and the Google data transport libraries, under the [Android Software Development Kit License](https://developer.android.com/studio/terms). Builds without the owner's Firebase configuration ship these libraries but never start them.

## Live documents

Live editing of sheets merges changes with [Yjs](https://github.com/yjs/yjs) `yjs` 13.6.33 (MIT License, Copyright (c) 2023 Kevin Jahns and the Yjs contributors), and the packages it depends on: [lib0](https://github.com/dmonad/lib0) 0.2.120 (MIT License, Copyright (c) 2019 Kevin Jahns) and [isomorphic.js](https://github.com/dmonad/isomorphic.js) 0.2.5 (MIT License, Copyright (c) 2020 Kevin Jahns). Each license text is in its repository's `LICENSE` file; the full list of bundled packages and their notices is in Settings, under open source licenses.

## Motion pages

The motion deck runtime that SpecWithCode inlines into stage pages (`specwithcode:motion-deck`) embeds the Latin subset of [Archivo](https://github.com/Omnibus-Type/Archivo) (SIL Open Font License 1.1, Copyright 2020 The Archivo Project Authors), from `@fontsource-variable/archivo` 5.3.0, unchanged, as the display face "SpecWithCode Display". Its license text ships beside it (`apps/server/src/htmlRender/artifact-libs/fonts/OFL.txt`) and inside every page that uses the runtime. Its tone-mapping constants follow [three.js](https://github.com/mrdoob/three.js) r180 (MIT License, Copyright 2010-2025 Three.js Authors).
