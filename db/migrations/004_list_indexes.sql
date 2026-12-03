-- Support bounded, ordered catalogue/history pages as the collection grows.
CREATE INDEX photos_admin_listing ON photos(created_at DESC,id);
CREATE INDEX photos_public_listing ON photos(created_at DESC,id) WHERE published=true;
CREATE INDEX orders_customer_history ON orders(email,paid_at DESC,id) WHERE status='paid';
CREATE INDEX orders_admin_listing ON orders(created_at DESC,id);
CREATE INDEX email_outbox_listing ON email_outbox(created_at DESC,id);
