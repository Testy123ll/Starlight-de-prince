-- Allow customers to be saved with only a name (phone number optional)
ALTER TABLE public.customers
  ALTER COLUMN phone SET DEFAULT '';

ALTER TABLE public.customers
  DROP CONSTRAINT IF EXISTS customers_phone_check;

ALTER TABLE public.customers
  ADD CONSTRAINT customers_phone_check
  CHECK (char_length(trim(phone)) = 0 OR char_length(trim(phone)) >= 7);
