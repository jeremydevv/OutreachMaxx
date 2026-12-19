use std::{
    fs::{self, File, OpenOptions},
    io::{Seek, Write},
    path::Path,
};

pub struct Lease(File);

fn legacy_in_use(directory: &Path) -> bool {
    #[cfg(unix)]
    if let Ok(target) = fs::read_link(directory.join("SingletonLock")) {
        if let Some(pid) = target
            .to_str()
            .and_then(|text| text.rsplit('-').next())
            .and_then(|s| s.parse::<i32>().ok())
            .filter(|v| *v > 0)
        {
            // Signal zero only checks liveness. Never move or unlink Chromium's lock.
            return unsafe { libc::kill(pid, 0) } == 0
                || std::io::Error::last_os_error().kind() == std::io::ErrorKind::PermissionDenied;
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Chromium holds this file open for writing with delete-on-close.
        // Probe it without creating, truncating or deleting a legacy lock.
        if let Err(error) = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(directory.join("lockfile"))
        {
            return error.kind() != std::io::ErrorKind::NotFound;
        }
    }
    false
}

impl Lease {
    pub fn acquire(directory: &Path) -> std::io::Result<Self> {
        let mut dir = fs::DirBuilder::new();
        dir.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            dir.mode(0o700);
        }
        dir.create(directory)?;
        let mut options = OpenOptions::new();
        options.create(true).read(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = options.open(directory.join(".desktop-owner"))?;
        file.try_lock()?;
        file.set_len(0)?;
        writeln!(file, "{}", std::process::id())?;
        let lease = Self(file);
        // Check after publishing our PID. The reference build performs its
        // matching check once it holds the Chromium profile lock.
        if legacy_in_use(directory) {
            return Err(std::io::Error::from(std::io::ErrorKind::WouldBlock));
        }
        Ok(lease)
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let _ = self.0.rewind();
        let _ = self.0.set_len(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_two_writers_in_one_profile() {
        let directory = std::env::temp_dir().join(format!("outreach-lease-{}", std::process::id()));
        let lease = Lease::acquire(&directory).unwrap();
        assert!(Lease::acquire(&directory).is_err());
        drop(lease);
        drop(Lease::acquire(&directory).unwrap());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                format!("machine-{}", std::process::id()),
                directory.join("SingletonLock"),
            )
            .unwrap();
            assert!(Lease::acquire(&directory).is_err());
            assert!(directory.join("SingletonLock").is_symlink());
            fs::remove_file(directory.join("SingletonLock")).unwrap();
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let lock = directory.join("lockfile");
            let legacy = OpenOptions::new()
                .write(true)
                .create_new(true)
                .share_mode(1)
                .open(&lock)
                .unwrap();
            assert!(Lease::acquire(&directory).is_err());
            drop(legacy);
            drop(Lease::acquire(&directory).unwrap());
            fs::remove_file(lock).unwrap();
        }
        fs::remove_file(directory.join(".desktop-owner")).unwrap();
        fs::remove_dir(directory).unwrap();
    }
}
