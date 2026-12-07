-- IP addresses and CIDR ranges whose events are not recorded for this site (e.g. the owner's own)
ALTER TABLE sites ADD COLUMN ignore_ips TEXT[] NOT NULL DEFAULT '{}';
