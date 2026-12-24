-- Смена ключа переписки медцентра без отключения остальных рабочих мест (увольнение сотрудника, удалённое устройство).
-- Закрытых ключей сервер по прежнему не видит: новый ключ для каждого рабочего места зашифрован ключом этого места.
ALTER TABLE e2ee_keys ADD COLUMN rotate_at timestamptz;   -- ключ пора сменить: с этого момента его знает тот, кто больше не работает

-- Где работает устройство: 'app' (приложение или общий вход), 'c:' + clinic_devices.token_hash (рабочее место сотрудников),
-- NULL: ещё не известно (не открывалось после обновления). Нужно, чтобы новый ключ не ушёл на компьютер уволенного.
ALTER TABLE e2ee_devices ADD COLUMN place text CHECK (place IS NULL OR char_length(place) <= 200);

-- Цепочка смен: новый ключ подписан прежним. По ней собеседник сам проверяет, что ключ сменил медцентр, а не сервер.
CREATE TABLE e2ee_rotations (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  old_enc    text NOT NULL CHECK (char_length(old_enc) <= 200),
  old_sig    text NOT NULL CHECK (char_length(old_sig) <= 200),
  new_enc    text NOT NULL CHECK (char_length(new_enc) <= 200),
  new_sig    text NOT NULL CHECK (char_length(new_sig) <= 200),
  proof      text NOT NULL CHECK (char_length(proof) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX e2ee_rotations_user ON e2ee_rotations(user_id, id);

-- Новый ключ для рабочего места: забирает его только само место, лежит до следующей смены.
CREATE TABLE e2ee_rekeys (
  device_id  uuid PRIMARY KEY REFERENCES e2ee_devices(id) ON DELETE CASCADE,
  box        text NOT NULL CHECK (char_length(box) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now()
);
