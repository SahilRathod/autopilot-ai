"""GCP adapters. IAM credentials are obtained at runtime, never from key files."""
from datetime import timedelta
from functools import cached_property


class FirestoreJobs:
    def __init__(self, project):
        from google.cloud import firestore
        self.fs=firestore
        self.db=firestore.Client(project=project)
        self.docs=self.db.collection("pilot_jobs")

    def get(self, job):
        return self.docs.document(job).get().to_dict()

    def change(self, job, func):
        ref=self.docs.document(job)

        @self.fs.transactional
        def update(transaction):
            old=ref.get(transaction=transaction).to_dict()
            new=func(old)
            if new is not None and new!=old:
                transaction.set(ref,new)
            return new
        return update(self.db.transaction())

    def due(self, stamp):
        from google.cloud.firestore_v1.base_query import FieldFilter
        return [doc.id for doc in self.docs.where(filter=FieldFilter("due_at","<=",stamp))
                .order_by("due_at").limit(12).stream()]

    def recent(self, owner):
        from google.cloud.firestore_v1.base_query import FieldFilter
        return [doc.to_dict() for doc in self.docs.where(filter=FieldFilter("owner","==",owner))
                .order_by("created",direction=self.fs.Query.DESCENDING).limit(30).stream()]


class CloudMedia:
    def __init__(self, project, name, signer=None):
        from google.cloud import storage
        self.client=storage.Client(project=project)
        self.bucket=self.client.bucket(name)
        self.signer=signer

    @cached_property
    def credentials(self):
        import google.auth
        credentials,_=google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        return credentials

    def sign(self):
        from google.auth.transport.requests import Request
        self.credentials.refresh(Request())
        return dict(service_account_email=self.signer, access_token=self.credentials.token)

    def upload_form(self,key,max_bytes):
        return self.client.generate_signed_post_policy_v4(
            self.bucket.name,key,expiration=timedelta(minutes=10),
            fields={"Content-Type":"video/mp4"},
            conditions=[["content-length-range",1,max_bytes]],
            **self.sign())

    def inspect(self,key):
        obj=self.bucket.get_blob(key,timeout=15)
        return (obj.size,obj.content_type,obj.generation) if obj else None

    def download(self,key,generation,path):
        self.bucket.blob(key,generation=generation).download_to_filename(
            str(path),if_generation_match=generation,timeout=35,retry=None)

    def save(self,key,path):
        obj=self.bucket.blob(key)
        obj.upload_from_filename(str(path),content_type="video/mp4",if_generation_match=0,timeout=30,retry=None)
        return obj.generation

    def preview(self,key,generation):
        return self.bucket.blob(key,generation=generation).generate_signed_url(
            version="v4",expiration=timedelta(minutes=5),method="GET",generation=generation,
            **self.sign())
