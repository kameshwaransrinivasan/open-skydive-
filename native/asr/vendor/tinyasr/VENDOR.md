# Vendored TinyASR source

- Upstream: https://github.com/dkaraush/tinyasr
- Commit: `caecfc07cc1ebc5cc13337642ae7641c56455a6d` (2027-01-01)
- License: Apache-2.0 (`LICENSE` in this folder, unchanged)
- Contents: `src/`, `include/`, `Cargo.toml`, `README.md`, `LICENSE`, exported with `git archive` and **not modified**.
  The upstream model packs (~1.3 GB, every language) are not vendored; SPIDY ships only the Tamil pack under
  `resources/models/tinyasr/` with its own checksum manifest.
- Why vendored: a git dependency would download the whole upstream repository including all model packs on every
  clean build; vendoring keeps builds reproducible and offline.

SHA-256 of every vendored file (re-check with `sha256sum -c` from this folder):

```
ecc3f7b937890a19f6c856afb11ea65fd6f838758736c9de4522d09df1e8ab1c Cargo.toml
33784b10f073947805fd4b878febd8b8761c92ba17a71a010de19cae32b4b073 include/tinyasr.h
5f237241d476d435200d75534a5661984933f9f687999f782a0947fa69ca4c7b include/tinylid.h
3ddf9be5c28fe27dad143a5dc76eea25222ad1dd68934a047064e56ed2fa40c5 LICENSE
924264467b4d897ff2055ad0659597dcf3fdad83bb33b8e1fa8ac27e05685fa9 README.md
190204cee75fb4aea4c14fa262acdcd77ff8285a8d369740e3ce6fb5947a8538 src/compat.rs
c2cbfbe59de13a106996f85823e9b245657ea80615d8d4fde78c3b49e56f4bbc src/context.rs
3e21f91fc76548bac89a7f93a4e43d6659dcce16059090dbe62b9f950293efe1 src/fbank.rs
df8a0f6fdb57014064bc5185ab6f37a48ed159662181a7e14eb2d4d713d3af95 src/ffi.rs
62b98d037c4108b1dc5f959c3f798902b206b663d1a1cb4b7e9279a4b0f7f08b src/file.rs
be8b1d8e57e2f6f2faf208bfe3c8b44221195c81c3e6704dc0946c1524858e21 src/kernels.rs
f3b1d807c106a6f2f42f7373a1b58a87bf3dabf5505f6196304165b5605167d6 src/lib.rs
c1a3c8ef15d7c75ed981878ecd913077d0245dcc666a26b497ef88a8266431cb src/lid/ffi.rs
b11620d7319feb15d29cc75c09ae0d72639ffaa927b969359950a40325b194d7 src/lid/gemm.rs
f4dd9125a780495384bf60169633096839f9eb649722281837b108175e43d5f1 src/lid/mod.rs
eca0abb55327f300ec5dd7eb5878b764f0d2959a94caa9334709d07fd0a40766 src/model.rs
1798d94ce171c6e36f56819c1b76081d8ed3890de159d305859a1de6d8ddd028 src/no_std_runtime.rs
9b9cad13a3bc7b8ecd88eaec6236842e5636eec83be87cf9618156d0bcd5c315 src/onnx.rs
19a48b7dc8803964c68197fb1bf6dfbe0d15d8f8dcc89dd4ccc3b875a02f21c0 src/par.rs
bf36dc581b7ee2565b01c855ef2cfc0ffcb06ef47d95a1477aebf2eca7d57e85 src/pool.rs
b0530b8e357ecf0445b2359ffd0cfb01d2ceef7ed9044929f192758def27d621 src/session.rs
2e4a0d4ebb87af9470674c3c908cc452d3365d30902eb4975d489176e9a151c1 src/text.rs
f7144bd458285cad7684f274f2a0f90fd8c0e944b9703ec3e4ea2b4d4316b45e src/tinypar.rs
673dc156f6b0fe2b208567409cdfc98af88bd20682df2a2ab8cb5529ba3fd80f src/vad.rs
94f8aa54ca49f0508fb7853c10bc276691b27445524e928733e3a4ebf1a8aadd src/zapformer.rs
```
