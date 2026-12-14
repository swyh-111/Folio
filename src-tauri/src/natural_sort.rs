use std::cmp::Ordering;

/// Natural comparison for file and folder names (case-insensitive ASCII, numeric chunks compared by value).
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let mut i = 0;
    let mut j = 0;

    while i < ab.len() && j < bb.len() {
        let ca = ab[i];
        let cb = bb[j];

        if ca.is_ascii_digit() && cb.is_ascii_digit() {
            let start_i = i;
            while i < ab.len() && ab[i].is_ascii_digit() {
                i += 1;
            }
            let start_j = j;
            while j < bb.len() && bb[j].is_ascii_digit() {
                j += 1;
            }

            let num_a = &ab[start_i..i];
            let num_b = &bb[start_j..j];

            let trim_a = trim_leading_zeros(num_a);
            let trim_b = trim_leading_zeros(num_b);

            match trim_a.len().cmp(&trim_b.len()) {
                Ordering::Equal => match trim_a.cmp(trim_b) {
                    Ordering::Equal => {
                        // Shorter raw representation first (e.g. "1" < "01")
                        match num_a.len().cmp(&num_b.len()) {
                            Ordering::Equal => continue,
                            other => return other,
                        }
                    }
                    other => return other,
                },
                other => return other,
            }
        } else {
            let la = ca.to_ascii_lowercase();
            let lb = cb.to_ascii_lowercase();
            match la.cmp(&lb) {
                Ordering::Equal => {
                    i += 1;
                    j += 1;
                }
                other => return other,
            }
        }
    }

    ab.len().cmp(&bb.len())
}

fn trim_leading_zeros(bytes: &[u8]) -> &[u8] {
    let mut idx = 0;
    while idx < bytes.len() && bytes[idx] == b'0' {
        idx += 1;
    }
    &bytes[idx..]
}

#[cfg(test)]
mod tests {
    use super::natural_cmp;
    use std::cmp::Ordering;

    #[test]
    fn sorts_numeric_chunks_naturally() {
        let mut names = vec!["10.jpg", "2.jpg", "0001.jpg", "0020.jpg", "0003.jpg"];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(
            names,
            vec!["0001.jpg", "2.jpg", "0003.jpg", "10.jpg", "0020.jpg"]
        );
    }

    #[test]
    fn case_insensitive_prefix_and_mixed() {
        assert_eq!(natural_cmp("IMG_2.png", "img_10.png"), Ordering::Less);
        assert_eq!(natural_cmp("abc", "ABC"), Ordering::Equal);
        assert_eq!(natural_cmp("1.jpg", "01.jpg"), Ordering::Less);
    }
}
