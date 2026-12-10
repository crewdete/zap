//! "Abrir formulário" (1.4.0): the public QR form opens in the default browser, never inside
//! the app window. Only the official public form address is accepted:
//! `https://zappro-beige.vercel.app/q/<token>` with a 22-character token (the QR token
//! alphabet). Anything else is refused, so the command is not a general URL opener.

pub const PUBLIC_FORM_PREFIX: &str = "https://zappro-beige.vercel.app/q/";

pub fn is_public_form_url(url: &str) -> bool {
    match url.strip_prefix(PUBLIC_FORM_PREFIX) {
        Some(token) => {
            token.len() == 22
                && token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::is_public_form_url;

    #[test]
    fn accepts_the_official_form_url() {
        assert!(is_public_form_url("https://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr_-12"));
    }

    #[test]
    fn refuses_anything_else() {
        for url in [
            "",
            "https://zappro-beige.vercel.app/q/",
            "https://zappro-beige.vercel.app/q/short",
            "https://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr_-123",
            "https://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr_-1?",
            "https://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr/-12",
            "https://zappro-beige.vercel.app/admin/AbCdEfGhIjKlMnOpQr_-12",
            "http://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr_-12",
            "https://zappro-beige.vercel.app.evil.test/q/AbCdEfGhIjKlMnOpQr_-12",
            "https://evil.test/q/AbCdEfGhIjKlMnOpQr_-12",
            "file:///C:/Windows/System32/calc.exe",
            "zappro://q/AbCdEfGhIjKlMnOpQr_-12",
            "https://zappro-beige.vercel.app/q/AbCdEfGhIjKlMnOpQr_-1é",
        ] {
            assert!(!is_public_form_url(url), "{url}");
        }
    }
}
