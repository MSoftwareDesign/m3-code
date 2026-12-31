cask "m3-code" do
  version "0.1.94"
  sha256 "bc5615e2d829e0d9f52182c2152fbeec4efec537de5665dffadb8244b63a169b"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
