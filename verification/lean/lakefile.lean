import Lake
open Lake DSL

package «taiyin-verification» where

@[default_target]
lean_lib «TaiyinVerification» where
  roots := #[`Rhythm, `Jianzi, `Pitch, `Fingering, `Wav, `Midi, `Board]
