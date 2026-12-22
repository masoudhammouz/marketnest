# MarketNest database ERD

The diagram includes the eight kit tables, the six application tables and the migration ledger. Labels `FK` mark actual database constraints. `tenant_id` is a logical tenant reference on denormalized rows, even where the kit does not declare an additional foreign key. Relationships labeled `logical_*` are unenforced by database foreign keys. The entire schema, including indexes and the `active_stores` view, is in [ddl.sql](../db/schema/ddl.sql).

```mermaid
erDiagram
  TENANTS ||..o{ STORES : owns
  TENANTS ||--o{ TENANT_MEMBERS : has
  APP_USERS ||--o{ TENANT_MEMBERS : joins
  STORES ||..o{ PRODUCTS : lists
  STORES ||..o{ CUSTOMERS : registers
  STORES ||..o{ ORDERS : receives
  CUSTOMERS ||..o{ ORDERS : places
  ORDERS ||..o{ ORDER_ITEMS : contains
  PRODUCTS ||..o{ ORDER_ITEMS : purchased_as
  ORDERS ||..o{ PAYMENTS : has
  APP_USERS ||--o{ CUSTOMER_LINKS : has
  STORES ||--o{ CUSTOMER_LINKS : scopes
  CUSTOMERS ||..o{ CUSTOMER_LINKS : mapped_to
  STORES ||--o| STORE_MODERATION : moderated_by
  APP_USERS ||..o{ STORE_MODERATION : changes
  APP_USERS ||--o{ CART_ITEMS : owns
  STORES ||..o{ CART_ITEMS : scopes
  PRODUCTS ||--o{ CART_ITEMS : selected_as
  STORES ||..o{ EVENTS : logical_store
  CUSTOMERS |o..o{ EVENTS : logical_customer
  PRODUCTS |o..o{ EVENTS : logical_product
  ORDERS |o..o{ EVENTS : logical_order
  TENANTS |o..o{ AUDIT_LOG : logical_tenant
  APP_USERS |o..o{ AUDIT_LOG : logical_actor

  TENANTS {
    INT id PK
    VARCHAR name
    ENUM plan
    CHAR country_code
    DATETIME created_at
  }
  STORES {
    INT id PK
    INT tenant_id FK
    VARCHAR name
    VARCHAR slug UK
    CHAR currency
    DATETIME created_at
  }
  PRODUCTS {
    BIGINT id PK
    INT tenant_id
    INT store_id FK
    VARCHAR sku
    VARCHAR title
    VARCHAR category
    DECIMAL price
    INT stock_qty
    TINYINT is_active
    DATETIME created_at
  }
  CUSTOMERS {
    BIGINT id PK
    INT tenant_id
    INT store_id FK
    VARCHAR email
    VARCHAR first_name
    VARCHAR last_name
    VARCHAR phone
    VARCHAR city
    CHAR country_code
    DATETIME created_at
  }
  ORDERS {
    BIGINT id PK
    INT tenant_id
    INT store_id FK
    BIGINT customer_id FK
    VARCHAR order_number
    ENUM status
    ENUM channel
    CHAR currency
    DECIMAL subtotal
    DECIMAL shipping_fee
    DECIMAL discount
    DECIMAL total
    SMALLINT item_count
    VARCHAR shipping_city
    CHAR shipping_country
    DATETIME created_at
    DATETIME updated_at
  }
  ORDER_ITEMS {
    BIGINT id PK
    INT tenant_id
    BIGINT order_id FK
    BIGINT product_id FK
    SMALLINT quantity
    DECIMAL unit_price
    DECIMAL line_total
  }
  PAYMENTS {
    BIGINT id PK
    INT tenant_id
    BIGINT order_id FK
    ENUM provider
    ENUM status
    DECIMAL amount
    CHAR currency
    VARCHAR provider_ref
    DATETIME created_at
  }
  EVENTS {
    BIGINT id PK
    INT tenant_id
    INT store_id
    BIGINT customer_id
    CHAR session_id
    ENUM event_type
    BIGINT product_id
    BIGINT order_id
    ENUM device
    CHAR country_code
    JSON properties
    DATETIME occurred_at PK "partition key, monthly"
  }
  APP_USERS {
    BIGINT id PK
    VARCHAR email UK
    CHAR password_hash
    VARCHAR full_name
    CHAR country_code
    ENUM role
    ENUM status
    SMALLINT failed_logins
    DATETIME locked_until
    DATETIME last_login_at
    DATETIME created_at
    DATETIME updated_at
  }
  TENANT_MEMBERS {
    INT tenant_id PK,FK
    BIGINT user_id PK,FK
    ENUM member_role
    DATETIME created_at
  }
  CUSTOMER_LINKS {
    BIGINT user_id PK,FK
    INT store_id PK,FK
    INT tenant_id
    BIGINT customer_id FK
    DATETIME created_at
  }
  STORE_MODERATION {
    INT store_id PK,FK
    INT tenant_id
    ENUM status
    VARCHAR reason
    BIGINT changed_by FK
    DATETIME changed_at
  }
  AUDIT_LOG {
    BIGINT id PK
    INT tenant_id
    BIGINT actor_user_id
    VARCHAR action
    VARCHAR target_type
    BIGINT target_id
    VARCHAR ip
    JSON details
    DATETIME created_at
  }
  CART_ITEMS {
    BIGINT user_id PK,FK
    BIGINT product_id PK,FK
    INT store_id FK
    INT tenant_id
    SMALLINT quantity
  }
  SCHEMA_MIGRATIONS {
    VARCHAR name PK
    DATETIME applied_at
  }
```

Composite unique keys include `products(store_id, sku)`, `customers(store_id, email)`, and `customer_links(store_id, customer_id)`. A customer belongs to one store; a platform shopper can link to one customer row per store. `schema_migrations` tracks applied DDL and `active_stores` is a view of stores whose moderation status allows browsing.

The shared schema places `tenant_id` on tenant-owned rows and `store_id` on store-scoped rows. Order lines and payments derive the store through `order_id`; global identities and the migration ledger are platform-level. Merchant APIs derive tenant scope from signed-in membership. Store/tenant-leading indexes (for example, `ix_orders_store_created`, `ix_orders_store_status`, `ix_products_store_category`) efficiently constrain marketplace queries, while shopper-specific keys use `user_id` and direct PK/FK lookups. The audit and event tables keep logical IDs without foreign-key checks for append-heavy logging. Since T06, `events` is partitioned by month on `occurred_at` (33 partitions), so its primary key is `(id, occurred_at)`; its T02 indexes are local to each partition. Cross-tenant consistency on denormalized identifiers is enforced by the application's scoped queries and writes.
