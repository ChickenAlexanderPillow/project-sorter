//! Bounded overview for PCM WAVs. Other formats retain the normal player.
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

pub fn waveform(path: &Path) -> Vec<u8> {
    std::fs::File::open(path)
        .and_then(peaks)
        .unwrap_or_default()
}

fn peaks(mut file: impl Read + Seek) -> io::Result<Vec<u8>> {
    let length = file.seek(SeekFrom::End(0))?;
    file.rewind()?;
    let mut buf = [0u8; 12];
    file.read_exact(&mut buf)?;
    if &buf[..4] != b"RIFF" || &buf[8..] != b"WAVE" {
        return Ok(vec![]);
    }
    let mut bytes = 0;
    for _ in 0..128 {
        file.read_exact(&mut buf[..8])?;
        let size = u32::from_le_bytes(buf[4..8].try_into().unwrap()) as u64;
        let start = file.stream_position()?;
        if start + size > length {
            return Ok(vec![]);
        }
        match &buf[..4] {
            b"fmt " if size >= 16 => {
                let mut fmt = [0u8; 40];
                file.read_exact(&mut fmt[..size.min(40) as usize])?;
                let tag = u16::from_le_bytes([fmt[0], fmt[1]]);
                if tag != 1 && !(tag == 0xfffe && fmt[24..26] == [1, 0]) {
                    return Ok(vec![]);
                }
                bytes = match u16::from_le_bytes([fmt[14], fmt[15]]) {
                    16 => 2,
                    24 => 3,
                    32 => 4,
                    _ => return Ok(vec![]),
                };
            }
            b"data" if bytes > 0 && size >= bytes as u64 => {
                let mut bins = vec![0u8; 512];
                let mut chunk = vec![0u8; 96 * 1024];
                let mut offset = 0;
                while offset < size {
                    let n = (size - offset).min(chunk.len() as u64) as usize;
                    file.read_exact(&mut chunk[..n])?;
                    for (i, sample) in chunk[..n].chunks_exact(bytes).enumerate() {
                        let v = i16::from_le_bytes([sample[bytes - 2], sample[bytes - 1]])
                            .unsigned_abs();
                        let bin = ((offset + (i * bytes) as u64) * 512 / size) as usize;
                        bins[bin] = bins[bin].max((v / 129) as u8);
                    }
                    offset += n as u64;
                }
                return Ok(bins);
            }
            _ => {}
        }
        file.seek(SeekFrom::Start(start + size + size % 2))?;
    }
    Ok(vec![])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measures_pcm_with_padding_and_rejects_truncated_data() {
        let mut wav=b"RIFF\0\0\0\0WAVEJUNK\x01\0\0\0x\0fmt \x10\0\0\0\x01\0\x01\0\x80\xbb\0\0\0\0\0\0\x03\0\x18\0data\x06\0\0\0\0\0\x80\0\0\x40".to_vec();
        let bins = peaks(io::Cursor::new(&wav)).unwrap();
        assert_eq!((bins[0], bins[256]), (254, 127));
        wav.pop();
        assert!(peaks(io::Cursor::new(wav)).unwrap().is_empty());
    }
}
