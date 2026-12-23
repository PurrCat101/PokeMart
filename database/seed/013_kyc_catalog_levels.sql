-- All products require verification. Preserve the higher Master tier.
UPDATE listings SET required_kyc_level = GREATEST(required_kyc_level, 1);
