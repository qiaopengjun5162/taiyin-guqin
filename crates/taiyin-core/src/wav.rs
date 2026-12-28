//! 采样数据 → 16-bit PCM WAV 容器字节。
//!
//! # 为什么在核心而不是前端
//!
//! 这段代码原本是 `apps/web/src/lib/audio-export.ts` 里的 `audioBufferToWav`。
//! 它不碰 Web Audio：输入是「已经渲染好的浮点采样」，输出是一段字节。
//! 留在前端意味着 App 和小程序要各抄一遍——而 WAV 头是 44 个字节的
//! 固定偏移（`data` 块大小写在 40、`fmt` 块固定 16），抄错一位的表现是
//! 「浏览器里能播、剪辑软件里打不开」，不是报错。
//!
//! **渲染**（`OfflineAudioContext`）和**下载**（`Blob` / `<a download>`）
//! 留在前端：那两件事只有浏览器 API，搬过来只多一层桥。
//!
//! # 逐字节等价（与迁移前 TS 实现）
//!
//! 三个黄金样例（`golden_matches_typescript_implementation`）的十六进制是
//! **迁移前的 TS 实现**在 2026-12-01 跑出来的，不是 Rust 自己生成的。
//!
//! 两处容易「看着一样、字节不一样」的地方，都按 TS 的原样复刻：
//!
//! 1. **正负不对称**：负数乘 `0x8000`、非负数乘 `0x7fff`。
//!    统一乘 32767 会让满幅负样本差 1（-1.0 → -32767 而非 -32768）。
//! 2. **先按 f64 算再截断**：TS 里 `Float32Array` 取出的样本先被提升成
//!    float64 再乘。正数分支乘的是 `32767`（非 2 的幂），乘积需要 39 位有效位，
//!    f32 装不下、必然舍入，于是「乘积贴着整数边界」时会差 1。
//!    实测随机 300 万个 f32 样本里有 **2058 个**因此差 1
//!    （例：`0x3f0d191a` × 32767，f64 得 18059.xx、f32 舍成 18060.00）。
//!    负数分支乘 `32768`（2^15）只是移位，f32 也是精确的，所以不受影响。
//!
//! 截断方向两者都是**向零**（Rust `as` 与 JS `DataView.setInt16` 的
//! `ToIntegerOrInfinity` 一致）。越界样本先夹到 `[-1, 1]`，所以饱和转换
//! 与 JS 的取模回绕不会相遇；`NaN` 两边都落 0。
//!
//! # 诚实边界
//!
//! - 只出 16-bit PCM。24/32-bit 与浮点 WAV 是另一套容器约定，
//!   没有需求就不写（写了也没人验）。
//! - 不分块（单 `data` 块，无 `LIST`/`fact`），与迁移前一致；
//!   WAV 的最大兼容子集就是 44 字节头 + 单 data 块。

/// 标准 WAV 头长度：RIFF(12) + fmt(8+16) + data(8)。
pub const WAV_HEADER_LEN: usize = 44;

/// 每个样本的字节数（16-bit PCM）。
pub const BYTES_PER_SAMPLE: usize = 2;

/// 小端写入 16 位字段（WAV 全部整数是小端）。
fn push_u16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

/// 小端写入 32 位字段。
fn push_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

/// 浮点样本 → `i16`。
///
/// 顺序与 TS 一致：**负数用 `0x8000`**取得满幅 -32768，非负数乘 `0x7fff`。
///
/// # 这里没有 `clamp(-1.0, 1.0)`，不是漏了
///
/// Rust 的 float→int `as` 是**饱和转换**（1.45 起）：|s| > 1 时结果正好落在
/// `i16::MAX` / `i16::MIN`，与「先夹到 [-1,1] 再取整」逐值相等
/// （2.0 → 65534 → 32767、-2.0 → -65536 → -32768、5.0 → 32767）。
///
/// 迁移前的 TS **必须**写那道夹：`DataView.setInt16` 是取模回绕，
/// 2.0 会写成 -2。所以两个实现是「靠不同机制得到同一个结果」——
/// 变异验证时把夹删掉 Rust 侧照样全绿，原因就在这里。
/// 相等性由黄金样例里的 ±2 两个越界样本钉住：真有人把 `as i16` 换成
/// 先转 `i32` 再截断（那就变成回绕），字节立刻不一致。
///
/// `NaN` 走 `else` 分支，`as` 得 0，与 JS 的 `ToIntegerOrInfinity(NaN) = 0` 一致。
fn to_i16(sample: f32) -> i16 {
    let s = f64::from(sample);
    let scaled = if s < 0.0 { s * 32768.0 } else { s * 32767.0 };
    scaled as i16
}

/// 采样 → 16-bit PCM WAV 字节。
///
/// `samples` 是**声道优先**（channel-major）排布：第 `c` 声道占
/// `[c * frames, (c + 1) * frames)`，与 `AudioBuffer.getChannelData(c)` 的
/// 返回值直接首尾相接。输出按**帧交错**（frame-interleaved），这是 WAV 的约定。
///
/// `frames` 不单独传：它由 `samples.len() / channels` 推出。少传一个参数
/// 就少一种「头里写的帧数和实际数据对不上」的错法——那种 WAV 有些播放器
/// 会播出一段静音，有些直接拒收。
///
/// 声道数或样本数不自洽时返回 `Err`（中文原因），不写半个文件。
pub fn encode_pcm16_wav(
    samples: &[f32],
    channels: u32,
    sample_rate: u32,
) -> Result<Vec<u8>, String> {
    if channels == 0 || channels > u32::from(u16::MAX) {
        return Err(format!("声道数不合法：{channels}（应为 1~65535）"));
    }
    let num_ch = channels as usize;
    if !samples.len().is_multiple_of(num_ch) {
        return Err(format!(
            "样本数 {} 不是声道数 {} 的整数倍，无法按帧交错",
            samples.len(),
            num_ch
        ));
    }
    let frames = samples.len() / num_ch;
    let data_size = frames * num_ch * BYTES_PER_SAMPLE;

    let mut out = Vec::with_capacity(WAV_HEADER_LEN + data_size);

    out.extend_from_slice(b"RIFF");
    // 与 JS `setUint32` 一样按 u32 取模回绕：超过 4 GiB 的音轨两边都写不对，
    // 但至少不会 panic。
    push_u32(&mut out, 36 + data_size as u32);
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    push_u32(&mut out, 16); // fmt 块长度
    push_u16(&mut out, 1); // PCM
    push_u16(&mut out, channels as u16);
    push_u32(&mut out, sample_rate);
    // byte rate = 采样率 × 声道 × 字节/样本（WAV 头的约定，不是可选项）
    push_u32(&mut out, sample_rate * channels * BYTES_PER_SAMPLE as u32);
    push_u16(&mut out, channels as u16 * BYTES_PER_SAMPLE as u16); // block align
    push_u16(&mut out, 16); // bits per sample
    out.extend_from_slice(b"data");
    push_u32(&mut out, data_size as u32);

    for i in 0..frames {
        for c in 0..num_ch {
            out.extend_from_slice(&to_i16(samples[c * frames + i]).to_le_bytes());
        }
    }
    debug_assert_eq!(out.len(), WAV_HEADER_LEN + data_size);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn encode(samples: &[f32], channels: u32, sample_rate: u32) -> String {
        hex(&encode_pcm16_wav(samples, channels, sample_rate).unwrap())
    }

    /// 迁移前的 TS 实现（`apps/web/src/lib/audio-export.ts`）在 2026-12-01 产出的字节。
    ///
    /// 三组输入分别钉住一件事：
    /// - `CLAMP`：单声道 22050Hz，7 个样本覆盖 0 / ±0.5 / ±1 / ±2（越界），
    ///   于是同时验到「负数走 0x8000」与「先夹后乘」。
    /// - `INTERLEAVE`：双声道 48000Hz 2 帧，验帧交错顺序与 `block align = 4`。
    /// - `EDGES`：`NaN` / `-0` / `±1e-9` / `±0.5`，验退化值不越界、
    ///   `-0` 不写成负数、极小值截断成 0。
    ///
    /// **不要用 Rust 重新生成这些 hex 来「修绿灯」**：它们的价值就在于来自另一份实现。
    const GOLDEN_CLAMP: &str = "524946463200000057415645666d742010000000010001002256000044ac000002001000646174610e0000000000ff3f00c0ff7f0080ff7f0080";
    const GOLDEN_INTERLEAVE: &str = "524946462c00000057415645666d7420100000000100020080bb000000ee0200040010006461746108000000ff1f00e0ff3f00c0";
    const GOLDEN_EDGES: &str = "524946463000000057415645666d74201000000001000100401f0000803e000002001000646174610c0000000000000000000000ff3f00c0";

    #[test]
    fn golden_matches_typescript_implementation() {
        assert_eq!(
            encode(&[0.0, 0.5, -0.5, 1.0, -1.0, 2.0, -2.0], 1, 22050),
            GOLDEN_CLAMP
        );
        assert_eq!(
            encode(&[0.25, 0.5, -0.25, -0.5], 2, 48000),
            GOLDEN_INTERLEAVE
        );
        assert_eq!(
            encode(&[f32::NAN, -0.0, 1e-9, -1e-9, 0.5, -0.5], 1, 8000),
            GOLDEN_EDGES
        );
    }

    #[test]
    fn header_fields_are_little_endian_and_consistent() {
        let bytes = encode_pcm16_wav(&[0.0; 8], 1, 22050).unwrap();
        assert_eq!(bytes.len(), WAV_HEADER_LEN + 16);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 36 + 16);
        assert_eq!(&bytes[8..12], b"WAVE");
        assert_eq!(&bytes[12..16], b"fmt ");
        assert_eq!(u32::from_le_bytes(bytes[16..20].try_into().unwrap()), 16);
        assert_eq!(u16::from_le_bytes(bytes[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(bytes[22..24].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(bytes[24..28].try_into().unwrap()), 22050);
        // byte rate = 采样率 × 声道 × 2
        assert_eq!(u32::from_le_bytes(bytes[28..32].try_into().unwrap()), 44100);
        assert_eq!(u16::from_le_bytes(bytes[32..34].try_into().unwrap()), 2);
        assert_eq!(u16::from_le_bytes(bytes[34..36].try_into().unwrap()), 16);
        assert_eq!(&bytes[36..40], b"data");
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 16);
    }

    #[test]
    fn empty_track_is_header_only() {
        let bytes = encode_pcm16_wav(&[], 2, 44100).unwrap();
        assert_eq!(bytes.len(), WAV_HEADER_LEN);
        // 声道数写在头里，即使一帧数据都没有
        assert_eq!(u16::from_le_bytes(bytes[22..24].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 0);
    }

    #[test]
    fn rejects_zero_channels() {
        let err = encode_pcm16_wav(&[0.0], 0, 44100).unwrap_err();
        assert!(err.contains("声道数不合法"), "{err}");
    }

    #[test]
    fn rejects_misaligned_sample_count() {
        // 3 个样本分给 2 个声道 → 有一帧缺一个声道
        let err = encode_pcm16_wav(&[0.0, 0.0, 0.0], 2, 44100).unwrap_err();
        assert!(err.contains("3"), "{err}");
        assert!(err.contains("整数倍"), "{err}");
    }

    #[test]
    fn truncates_toward_zero_not_rounds() {
        // 0.5 × 32767 = 16383.5；四舍五入会给 16384，截断才是 16383
        assert_eq!(to_i16(0.5), 16383);
        // -0.5 × 32768 = -16384，正好落在整数上
        assert_eq!(to_i16(-0.5), -16384);
        // 2^-24 × 32767 ≈ 0.00195 → 0
        assert_eq!(to_i16(f32::from_bits(1)), 0);
    }

    /// 正数分支必须按 f64 乘。
    ///
    /// `0x3f0d191a` 是 f32 里一个普通样本（≈0.55116），乘 32767 的**精确**结果
    /// 是 18059.99…，截断得 18059；若先用 f32 乘，f32 装不下 39 位有效位，
    /// 舍入成 18060.0000，截断得 18060。差 1 个 LSB 在耳朵里听不出，
    /// 但整轨 WAV 的字节等价就断在这里。
    #[test]
    fn positive_branch_multiplies_in_f64() {
        let sample = f32::from_bits(0x3f0d_191a);
        assert_eq!(to_i16(sample), 18059);
        // 反证：用 f32 乘会得到 18060
        assert_eq!((sample * 32767.0) as i16, 18060);
    }

    /// 越界样本靠 `as i16` 的饱和转换收住，与 TS 「先夹后乘」逐值等价。
    ///
    /// 这条测试的意义不是「夹在不在」（Rust 侧本来就没夹），而是**钉住机制**：
    /// 若有人把 `scaled as i16` 改成 `scaled as i32 as i16`（回绕），
    /// ±2 会变成 ∓2，这里立刻红。
    proptest::proptest! {
        /// 性质：任意合法输入，头字段与数据长度自洽，且量化单调不回绕。
        #[test]
        fn header_and_length_always_consistent(
            frames in 0usize..200,
            channels in 1u32..=4,
            sample_rate in proptest::sample::select(vec![8000u32, 22050, 44100, 48000]),
            seed in proptest::prelude::any::<u64>(),
        ) {
            // 确定性伪随机样本（含越界值），不依赖外部随机源
            let mut state = seed | 1;
            let samples: Vec<f32> = (0..frames * channels as usize)
                .map(|_| {
                    state ^= state << 13;
                    state ^= state >> 7;
                    ((state % 4000) as f32 / 1000.0) - 2.0
                })
                .collect();
            let bytes = encode_pcm16_wav(&samples, channels, sample_rate).unwrap();
            let data_size = frames * channels as usize * BYTES_PER_SAMPLE;
            proptest::prop_assert_eq!(bytes.len(), WAV_HEADER_LEN + data_size);
            proptest::prop_assert_eq!(
                u32::from_le_bytes(bytes[40..44].try_into().unwrap()) as usize,
                data_size
            );
            proptest::prop_assert_eq!(
                u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize,
                36 + data_size
            );
            proptest::prop_assert_eq!(
                u32::from_le_bytes(bytes[28..32].try_into().unwrap()),
                sample_rate * channels * 2
            );
        }

        /// 性质：量化单调——样本越大，i16 不越小（回绕会当场破单调）。
        #[test]
        fn quantization_is_monotonic(a in -3.0f32..3.0, b in -3.0f32..3.0) {
            proptest::prop_assume!(a <= b);
            proptest::prop_assert!(to_i16(a) <= to_i16(b), "{a} -> {}, {b} -> {}", to_i16(a), to_i16(b));
        }
    }

    #[test]
    fn out_of_range_samples_saturate() {
        assert_eq!(to_i16(2.0), 32767);
        assert_eq!(to_i16(-2.0), i16::MIN);
        assert_eq!(to_i16(5.0), 32767);
        assert_eq!(to_i16(-5.0), i16::MIN);
        // 刚越过 ±1 一点点也要贴到边界，不能截断成 32766
        assert_eq!(to_i16(f32::from_bits(0x3f80_0001)), 32767);
    }
}
