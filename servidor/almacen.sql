-- Depósito privado: sin permisos públicos, solo se abre con enlaces firmados que da la función.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('libros', 'libros', false, 52428800, array['application/pdf', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
