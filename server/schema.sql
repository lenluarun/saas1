CREATE TABLE IF NOT EXISTS tenants(id text PRIMARY KEY, name text NOT NULL, slug text UNIQUE NOT NULL, plan text NOT NULL DEFAULT 'Growth', brand jsonb NOT NULL DEFAULT '{}', features jsonb NOT NULL DEFAULT '{"retail":true,"commerce":true,"events":true}');
CREATE TABLE IF NOT EXISTS staff(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,email text NOT NULL UNIQUE,password text NOT NULL,name text NOT NULL,role text NOT NULL CHECK(role IN ('owner','manager','cashier','gate','packer','floor')),agency boolean NOT NULL DEFAULT false,PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY,tenant_id text NOT NULL,staff_id text NOT NULL,expires_at timestamptz NOT NULL,FOREIGN KEY(tenant_id,staff_id) REFERENCES staff(tenant_id,id));
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS products(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,name text NOT NULL,sku text NOT NULL,barcode text NOT NULL,symbology text NOT NULL,category text NOT NULL,price int NOT NULL CHECK(price>=0),tax int NOT NULL DEFAULT 0,stock real NOT NULL CHECK(stock>=0),reorder real NOT NULL,unit text NOT NULL DEFAULT 'ea',image text NOT NULL DEFAULT '',batch text NOT NULL DEFAULT '',expiry date,promo jsonb NOT NULL DEFAULT '{}',PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,sku),UNIQUE(tenant_id,barcode));
CREATE TABLE IF NOT EXISTS customers(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,name text NOT NULL,phone text NOT NULL,email text NOT NULL DEFAULT '',points int NOT NULL DEFAULT 0,wallet int NOT NULL DEFAULT 0 CHECK(wallet>=0),PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,phone));
CREATE TABLE IF NOT EXISTS sales(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,reference text NOT NULL,customer_id text,customer text NOT NULL,channel text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),subtotal int NOT NULL,discount int NOT NULL,tax int NOT NULL,total int NOT NULL,status text NOT NULL DEFAULT 'Completed',cashier text NOT NULL,loyalty_claimed boolean NOT NULL DEFAULT false,PRIMARY KEY(tenant_id,id),FOREIGN KEY(tenant_id,customer_id) REFERENCES customers(tenant_id,id));
CREATE INDEX IF NOT EXISTS sales_date ON sales(tenant_id,created_at DESC);
CREATE TABLE IF NOT EXISTS sale_lines(tenant_id text NOT NULL,sale_id text NOT NULL,product_id text NOT NULL,qty real NOT NULL,name text NOT NULL,price int NOT NULL,tax int NOT NULL,discount int NOT NULL,tax_amount int NOT NULL,total int NOT NULL,PRIMARY KEY(tenant_id,sale_id,product_id),FOREIGN KEY(tenant_id,sale_id) REFERENCES sales,FOREIGN KEY(tenant_id,product_id) REFERENCES products);
CREATE TABLE IF NOT EXISTS payments(tenant_id text NOT NULL,sale_id text NOT NULL,method text NOT NULL,amount int NOT NULL CHECK(amount>=0),PRIMARY KEY(tenant_id,sale_id,method),FOREIGN KEY(tenant_id,sale_id) REFERENCES sales);
CREATE TABLE IF NOT EXISTS orders(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,reference text NOT NULL,customer text NOT NULL,address text NOT NULL,tracking text NOT NULL,status text NOT NULL DEFAULT 'Awaiting packing',items jsonb NOT NULL,packed jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,tracking));
CREATE TABLE IF NOT EXISTS events(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,name text NOT NULL,venue text NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,tiers jsonb NOT NULL,PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS tickets(tenant_id text NOT NULL,event_id text NOT NULL,id text NOT NULL,tier text NOT NULL,admit int NOT NULL,recipient text NOT NULL DEFAULT '',digest text NOT NULL,used_at timestamptz,gate text,PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,digest),FOREIGN KEY(tenant_id,event_id) REFERENCES events);
CREATE TABLE IF NOT EXISTS holds(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,name text NOT NULL,items jsonb NOT NULL,PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS returns(tenant_id text NOT NULL,sale_id text NOT NULL,reason text NOT NULL,state text NOT NULL DEFAULT 'Requested',created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,sale_id),FOREIGN KEY(tenant_id,sale_id) REFERENCES sales);
CREATE TABLE IF NOT EXISTS operations(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,actor text NOT NULL,kind text NOT NULL,result jsonb NOT NULL,PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS audit(tenant_id text NOT NULL REFERENCES tenants,id bigint GENERATED ALWAYS AS IDENTITY,actor text NOT NULL,action text NOT NULL,subject text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS outbox(tenant_id text NOT NULL REFERENCES tenants,id text NOT NULL,kind text NOT NULL,payload jsonb NOT NULL,state text NOT NULL DEFAULT 'pending',attempts int DEFAULT 0,next_attempt timestamptz DEFAULT now(),PRIMARY KEY(tenant_id,id));
CREATE INDEX IF NOT EXISTS due_outbox ON outbox(state,next_attempt);
ALTER TABLE products ADD COLUMN IF NOT EXISTS catalog_kind text NOT NULL DEFAULT 'retail';
CREATE TABLE IF NOT EXISTS invoice_counters(tenant_id text PRIMARY KEY REFERENCES tenants,next_value bigint NOT NULL);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS seller jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_reference ON sales(tenant_id,reference);
CREATE TABLE IF NOT EXISTS gateway_sessions(tenant_id text NOT NULL,id text UNIQUE NOT NULL,order_id text NOT NULL,provider text NOT NULL,bill jsonb NOT NULL,actor text NOT NULL,state text NOT NULL DEFAULT 'pending',url text,external_id text,PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,order_id),FOREIGN KEY(tenant_id,order_id) REFERENCES orders);
CREATE TABLE IF NOT EXISTS lots(tenant_id text NOT NULL,id text NOT NULL,product_id text NOT NULL,batch text NOT NULL,expiry date,quantity numeric(15,3) NOT NULL CHECK(quantity>=0),PRIMARY KEY(tenant_id,id),UNIQUE(tenant_id,product_id,batch),FOREIGN KEY(tenant_id,product_id) REFERENCES products);
CREATE INDEX IF NOT EXISTS lots_expiry ON lots(tenant_id,product_id,expiry);
CREATE TABLE IF NOT EXISTS stock_movements(tenant_id text NOT NULL,id text NOT NULL,source text NOT NULL,lot_id text NOT NULL,quantity numeric(15,3) NOT NULL CHECK(quantity>0),PRIMARY KEY(tenant_id,id),FOREIGN KEY(tenant_id,lot_id) REFERENCES lots);
CREATE INDEX IF NOT EXISTS stock_source ON stock_movements(tenant_id,source);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS monthly_fee int NOT NULL DEFAULT 0 CHECK(monthly_fee>=0);
ALTER TABLE tenants ALTER COLUMN monthly_fee SET DEFAULT 0;
CREATE TABLE IF NOT EXISTS portal_accounts(
 id text PRIMARY KEY, role text NOT NULL CHECK(role IN ('business','attendee')),
 email text NOT NULL, name text NOT NULL, company text NOT NULL DEFAULT '', password text NOT NULL,
 UNIQUE(role,email)
);
CREATE TABLE IF NOT EXISTS portal_sessions(
 token text PRIMARY KEY, account_id text NOT NULL REFERENCES portal_accounts, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS event_listings(
 tenant_id text NOT NULL, event_id text NOT NULL, published boolean NOT NULL DEFAULT false,
 category text NOT NULL, description text NOT NULL DEFAULT '', cover text NOT NULL DEFAULT 'hall',
 PRIMARY KEY(tenant_id,event_id), FOREIGN KEY(tenant_id,event_id) REFERENCES events
);
CREATE TABLE IF NOT EXISTS bookings(
 tenant_id text NOT NULL, id text NOT NULL UNIQUE, account_id text NOT NULL REFERENCES portal_accounts,
 event_id text NOT NULL, tier text NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 20),
 admit integer NOT NULL, unit_price integer NOT NULL, currency text NOT NULL,
 state text NOT NULL CHECK(state IN ('reserved','paid','expired')), provider text NOT NULL,
 buyer jsonb NOT NULL,seller jsonb NOT NULL,checkout_id text, checkout_url text, passes jsonb NOT NULL DEFAULT '[]', invoice_id text,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,event_id) REFERENCES events
);
CREATE INDEX IF NOT EXISTS booking_capacity ON bookings(tenant_id,event_id,tier,state);
CREATE INDEX IF NOT EXISTS booking_buyer ON bookings(account_id,created_at DESC);
CREATE TABLE IF NOT EXISTS pass_claims(
 tenant_id text NOT NULL,ticket_id text NOT NULL,booking_id text NOT NULL,digest text UNIQUE NOT NULL,claimed_by text REFERENCES portal_accounts,
 PRIMARY KEY(tenant_id,ticket_id),FOREIGN KEY(tenant_id,ticket_id) REFERENCES tickets,FOREIGN KEY(tenant_id,booking_id) REFERENCES bookings
);
CREATE INDEX IF NOT EXISTS wallet_claims ON pass_claims(claimed_by);
CREATE TABLE IF NOT EXISTS bills(
 tenant_id text NOT NULL REFERENCES tenants, id text NOT NULL, reference text NOT NULL, version integer NOT NULL,
 document jsonb NOT NULL, total integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,reference)
);
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='tillmark_tenant') THEN CREATE ROLE tillmark_tenant NOLOGIN; END IF; END $$;
GRANT tillmark_tenant TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO tillmark_tenant;
DO $$ DECLARE t text; BEGIN
FOREACH t IN ARRAY ARRAY['products','customers','sales','sale_lines','payments','orders','events','tickets','holds','returns','operations','audit','outbox','staff','gateway_sessions','lots','stock_movements','invoice_counters','event_listings','bookings','bills','pass_claims'] LOOP
EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
IF NOT EXISTS (SELECT FROM pg_policies WHERE tablename=t AND policyname='workspace') THEN
 EXECUTE format('CREATE POLICY workspace ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',t); END IF;
EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillmark_tenant',t);
END LOOP; END $$;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO tillmark_tenant;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS gateway_id text;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS gateway_url text;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS checked_at timestamptz;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT 'all';
ALTER TABLE staff ADD COLUMN IF NOT EXISTS last_login timestamptz;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS last_seen timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS seen timestamptz DEFAULT now();

ALTER TABLE tickets ADD COLUMN IF NOT EXISTS holder text NOT NULL DEFAULT '';
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS last_login timestamptz;
ALTER TABLE portal_accounts ADD COLUMN IF NOT EXISTS last_seen timestamptz;
ALTER TABLE portal_sessions ADD COLUMN IF NOT EXISTS seen timestamptz DEFAULT now();
CREATE INDEX IF NOT EXISTS bill_retention ON bills(paid_at) WHERE paid_at IS NOT NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT 'all';
