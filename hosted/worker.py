"""One bounded render attempt per Cloud Run Job invocation."""
import os

from hosted.adapters import CloudMedia,FirestoreJobs
from hosted.workflow import work_once


def main():
    project=os.environ["AP_FIREBASE_PROJECT"]
    result=work_once(FirestoreJobs(project),CloudMedia(project,os.environ["AP_MEDIA_BUCKET"]))
    if result:
        print("pilot run",result["id"],result["state"],flush=True)
    else:
        print("no due pilot runs",flush=True)


if __name__=="__main__":
    main()
