cask "m3-code" do
  version "0.1.82"
  sha256 "b76c4cbe06ad3e8b4a7aa3d98ba65325d99da44ecb59fd52baa9ea87bea6323d"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
