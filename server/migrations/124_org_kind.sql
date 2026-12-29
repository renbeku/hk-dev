-- Вид учреждения: медцентр, аптека или лаборатория. Роль аккаунта у всех clinic, вид выбирают при создании, потом он не меняется.
ALTER TABLE clinics ADD COLUMN kind text NOT NULL DEFAULT 'clinic' CHECK (kind IN ('clinic', 'pharmacy', 'lab'));
-- Общий вход с паролем есть только у прежних медцентров: он не знает ни должностей, ни закрытых разделов.
ALTER TABLE clinics ADD CONSTRAINT clinics_shared_login_kind CHECK (kind = 'clinic' OR NOT shared_login);

CREATE FUNCTION hk_clinic_kind_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'clinic kind is fixed' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER clinics_kind_fixed BEFORE UPDATE OF kind ON clinics FOR EACH ROW WHEN (NEW.kind IS DISTINCT FROM OLD.kind) EXECUTE FUNCTION hk_clinic_kind_fixed();

-- Врачей в аптеке и лаборатории нет, откуда бы ни пришла связь. От неё зависят и список врачей на странице, и запись.
CREATE FUNCTION hk_only_clinic_has_doctors() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM clinics WHERE user_id = NEW.clinic_id AND kind <> 'clinic') THEN
    RAISE EXCEPTION 'this organization has no doctors' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clinic_staff_only_clinic BEFORE INSERT ON clinic_staff FOR EACH ROW EXECUTE FUNCTION hk_only_clinic_has_doctors();
CREATE TRIGGER clinic_links_only_clinic BEFORE INSERT ON clinic_links FOR EACH ROW EXECUTE FUNCTION hk_only_clinic_has_doctors();

-- Дежурная аптека: отметка филиала, её видят пациенты.
ALTER TABLE clinic_branches ADD COLUMN duty boolean NOT NULL DEFAULT false;
