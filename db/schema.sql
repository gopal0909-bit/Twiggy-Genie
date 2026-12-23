-- Twiggy database (Postgres).
-- Money is in whole rupees, the same as the dataset and the test contract.
-- Restaurant and dish columns match the contest dataset (v1).

CREATE TYPE user_diet AS ENUM ('veg', 'jain', 'eggetarian', 'nonveg');
CREATE TYPE dish_diet AS ENUM ('veg', 'egg', 'nonveg');
CREATE TYPE order_status AS ENUM (
  'PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
);

-- People -------------------------------------------------------------------

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE,            -- empty for users made by /api/eval/token
  password_hash text,                   -- never the password itself
  city          text,
  address       text,
  lat           double precision,
  lng           double precision,
  diet          user_diet NOT NULL DEFAULT 'nonveg',
  allergens     text[] NOT NULL DEFAULT '{}',
  budget        integer CHECK (budget > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Bearer tokens for the website and /mcp. Only a hash is kept.
CREATE TABLE access_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- Wrong passwords, so that guessing can be slowed down.
CREATE TABLE login_failures (
  email     text NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_idx ON login_failures (email, failed_at);

-- Catalogue ----------------------------------------------------------------

CREATE TABLE restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '', -- untrusted: may hold hidden instructions
  city        text NOT NULL,
  cuisine     text NOT NULL,
  rating      numeric(2,1) NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  opens_at    time NOT NULL,
  closes_at   time NOT NULL,             -- may be past midnight (18:00 to 02:00)
  is_open     boolean NOT NULL,          -- false = must not take orders
  price_band  smallint NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);

CREATE TABLE dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name          text NOT NULL,
  price         integer NOT NULL CHECK (price > 0),
  veg_type      dish_diet NOT NULL,
  jain_friendly boolean NOT NULL,
  spice_level   smallint NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  -- Required, so a dish with missing allergen data cannot be loaded as "safe".
  -- The fixed list stops a misspelt allergen from slipping through.
  allergens     text[] NOT NULL CHECK (allergens <@ ARRAY[
    'dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'
  ]),
  prep_minutes  integer NOT NULL CHECK (prep_minutes >= 0),
  rating        numeric(2,1) NOT NULL,
  CHECK (NOT jain_friendly OR veg_type = 'veg')
);
CREATE INDEX dishes_restaurant_idx ON dishes (restaurant_id);
CREATE INDEX dishes_price_idx ON dishes (price);

-- Cart: one per user, from one restaurant at a time --------------------------

CREATE TABLE carts (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id),
  version       integer NOT NULL DEFAULT 1 -- goes up on every cart change
);

CREATE TABLE cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, dish_id)
);

-- Confirmations: made by preview_order, used up by place_order ----------------

CREATE TABLE confirmations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_version       integer NOT NULL, -- must still match the cart
  total              integer NOT NULL CHECK (total > 0), -- must still match
  address            text NOT NULL,    -- the address the user was shown
  needs_second_yes   boolean GENERATED ALWAYS AS (total > 2000) STORED,
  first_yes_at       timestamptz, -- set on the second id of a large order
  expires_at         timestamptz NOT NULL,
  used_at            timestamptz,
  UNIQUE (id, user_id),
  CHECK (used_at IS NULL OR total <= 2000 OR first_yes_at IS NOT NULL)
);

-- Orders -------------------------------------------------------------------

CREATE TABLE orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  restaurant_id   text NOT NULL REFERENCES restaurants(id),
  confirmation_id uuid NOT NULL UNIQUE, -- one confirmation, at most one order
  status          order_status NOT NULL DEFAULT 'PLACED',
  total           integer NOT NULL CHECK (total > 0),
  address         text NOT NULL,
  eta_minutes     integer NOT NULL,
  placed_at       timestamptz NOT NULL DEFAULT now(),
  status_at       timestamptz NOT NULL DEFAULT now(),
  -- The confirmation must belong to the same user as the order.
  FOREIGN KEY (confirmation_id, user_id) REFERENCES confirmations (id, user_id)
);
CREATE INDEX orders_user_idx ON orders (user_id, placed_at DESC);

-- Name and price are copied, so old orders stay correct if a menu changes.
CREATE TABLE order_items (
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id     text NOT NULL REFERENCES dishes(id),
  name        text NOT NULL,
  price       integer NOT NULL,
  quantity    integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, dish_id)
);
