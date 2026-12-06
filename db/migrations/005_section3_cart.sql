USE shopdb;

CREATE TABLE IF NOT EXISTS cart_items (
  user_id    BIGINT UNSIGNED   NOT NULL,
  store_id   INT UNSIGNED      NOT NULL,
  tenant_id  INT UNSIGNED      NOT NULL,
  product_id BIGINT UNSIGNED   NOT NULL,
  quantity   SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, product_id),
  KEY ix_cart_store (store_id),
  KEY ix_cart_product (product_id),
  CONSTRAINT fk_cart_user FOREIGN KEY (user_id) REFERENCES app_users (id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_store FOREIGN KEY (store_id) REFERENCES stores (id),
  CONSTRAINT fk_cart_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
  CONSTRAINT chk_cart_quantity CHECK (quantity > 0)
) ENGINE=InnoDB;
