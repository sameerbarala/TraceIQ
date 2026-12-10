INSERT INTO products (sku, name, description, category, price_cents, image) VALUES
 ('KB-101','Aurora Mechanical Keyboard','Hot-swappable 75% keyboard with tactile switches.','Peripherals',7499,'⌨️'),
 ('MS-202','Glide Wireless Mouse','Lightweight 58 g mouse with 26k DPI sensor.','Peripherals',3999,'🖱️'),
 ('HP-303','Nimbus Headphones','Over-ear noise-cancelling headphones, 40 h battery.','Audio',12999,'🎧'),
 ('MN-404','Vista 27" Monitor','27-inch 1440p IPS monitor, 165 Hz.','Displays',28999,'🖥️'),
 ('CM-505','Orbit Webcam','1080p60 webcam with dual microphones.','Video',5999,'📷'),
 ('SP-606','Pulse Speaker','Portable Bluetooth speaker, IP67.','Audio',4999,'🔊'),
 ('DK-707','Dockline USB-C Hub','10-in-1 USB-C dock with 100 W passthrough.','Accessories',6999,'🔌'),
 ('BG-808','Transit Laptop Bag','Water-resistant 15" laptop backpack.','Accessories',4499,'🎒')
ON CONFLICT (sku) DO NOTHING;
INSERT INTO customers (email, name) VALUES ('test.customer@shopiq.test','Test Customer')
ON CONFLICT (email) DO NOTHING;
